import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME = [
  "image/png", "image/jpeg", "image/webp", "image/gif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain", "text/csv",
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const body = await req.json();
    const { user_id, name, email, phone, company_name, project_name, project_type, questionnaire, attachment, website } = body;

    // Honeypot field (hidden in the form): only bots fill it. Pretend success
    // so they have no signal to adapt to.
    if (website) {
      return new Response(
        JSON.stringify({ success: true }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Input validation
    if (!user_id || typeof user_id !== "string" || !UUID_RE.test(user_id)) {
      return new Response(
        JSON.stringify({ error: "Invalid user_id" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!name || typeof name !== "string" || name.length > 255) {
      return new Response(
        JSON.stringify({ error: "Invalid name" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!email || typeof email !== "string" || email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response(
        JSON.stringify({ error: "Invalid email" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Validate user_id owns a published portfolio (a slug is what makes it
    // public), so the form can't be used to push leads into any workspace.
    const { data: branding, error: brandingError } = await supabase
      .from("branding_settings")
      .select("id")
      .eq("user_id", user_id)
      .not("slug", "is", null)
      .maybeSingle();

    if (brandingError || !branding) {
      return new Response(
        JSON.stringify({ error: "Invalid portfolio" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Validate the attachment before creating anything, so a rejected file
    // doesn't leave behind an orphan lead.
    let attachmentUpload: { binary: Uint8Array; name: string; type: string } | null = null;
    if (attachment && typeof attachment === "object" && attachment.data && attachment.name && attachment.type) {
      const fileType = String(attachment.type);
      if (!ALLOWED_MIME.includes(fileType)) {
        return new Response(
          JSON.stringify({ error: "File type not allowed" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      let binary: Uint8Array;
      try {
        const base64 = String(attachment.data).split(",").pop() || "";
        binary = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      } catch {
        return new Response(
          JSON.stringify({ error: "Invalid attachment" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (binary.byteLength > MAX_FILE_BYTES) {
        return new Response(
          JSON.stringify({ error: "File too large (max 5MB)" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      attachmentUpload = { binary, name: sanitizeFileName(String(attachment.name)), type: fileType };
    }

    // Rate limit per submitter IP and per portfolio owner.
    // cf-connecting-ip / x-real-ip are set by the platform's edge (Cloudflare)
    // and can't be spoofed by the caller, unlike the first x-forwarded-for
    // entry. x-forwarded-for is only a fallback for self-hosted setups.
    const clientIp = (
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-real-ip") ||
      (req.headers.get("x-forwarded-for") || "").split(",").pop() ||
      ""
    ).trim() || "unknown";
    const { data: allowed, error: rateLimitError } = await supabase.rpc("record_portfolio_onboard_submission", {
      p_owner_id: user_id,
      p_ip_hash: await sha256Hex(clientIp),
    });
    if (rateLimitError) throw rateLimitError;
    if (!allowed) {
      return new Response(
        JSON.stringify({ error: "Too many submissions. Please try again later." }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Sanitize optional string fields
    const safeName = name.trim().slice(0, 255);
    const safeEmail = email.trim().slice(0, 255);
    const safePhone = (phone && typeof phone === "string") ? phone.trim().slice(0, 50) : null;
    const safeCompany = (company_name && typeof company_name === "string") ? company_name.trim().slice(0, 255) : null;
    const safeProjectName = (project_name && typeof project_name === "string") ? project_name.trim().slice(0, 255) : `Enquiry from ${safeName}`;
    const safeProjectType = ["one-time", "amc", "retainer", "hourly"].includes(project_type) ? project_type : "one-time";

    // Questionnaire answers, as plain text on the lead
    const answers = questionnaire && typeof questionnaire === "object"
      ? Object.entries(questionnaire)
        .filter(([, v]) => typeof v === "string" && (v as string).trim())
        .slice(0, 50)
        .map(([question, answer]) => `${String(question).slice(0, 500)}\n${String(answer).trim().slice(0, 2000)}`)
        .join("\n\n")
      : "";

    const leadId = crypto.randomUUID();

    // Optional attachment. A failed upload doesn't lose the enquiry.
    let file: { file_url: string; file_name: string; file_type: string } | null = null;
    if (attachmentUpload) {
      const path = `${user_id}/portfolio-leads/${leadId}/${Date.now()}_${attachmentUpload.name}`;
      const { error: uploadError } = await supabase.storage
        .from("project-attachments")
        .upload(path, attachmentUpload.binary, { contentType: attachmentUpload.type, upsert: false });
      if (uploadError) {
        console.error("Attachment upload failed:", uploadError);
      } else {
        file = { file_url: path, file_name: attachmentUpload.name, file_type: attachmentUpload.type };
      }
    }

    // The enquiry becomes a lead. The client and project are only created when
    // the lead is won (convert_lead). The owner is notified by a trigger.
    const { error: leadError } = await supabase.from("leads").insert({
      id: leadId,
      user_id,
      title: safeProjectName || `Enquiry from ${safeName}`,
      contact_name: safeName,
      company_name: safeCompany,
      email: safeEmail,
      phone: safePhone,
      source: "portfolio",
      project_type: safeProjectType,
      details: answers || null,
      next_step: "Reply to the enquiry",
      next_step_date: new Date().toISOString().split("T")[0],
      ...(file ?? {}),
    });
    if (leadError) throw leadError;

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error:", error);
    return new Response(
      JSON.stringify({ error: "An error occurred processing your request" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
