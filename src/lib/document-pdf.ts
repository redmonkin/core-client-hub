import { supabase } from '@/integrations/supabase/client';
import { getPdfBase64, type PdfBranding } from '@/lib/pdf-export';
import { ProposalData, replacePlaceholders } from '@/lib/proposal-utils';

export interface PdfAttachment {
  filename: string;
  content: string;
}

/**
 * A proposal or contract as an email attachment: the same render as "Export
 * PDF" in the preview. Clients work from the attachment rather than the portal,
 * so this throws instead of letting the email go out without it.
 */
export async function documentPdfAttachment(
  kind: 'proposal' | 'contract',
  templateContent: string | null | undefined,
  data: ProposalData,
  branding?: PdfBranding | null,
): Promise<PdfAttachment> {
  if (!templateContent) throw new Error(`No ${kind} template found, so the PDF can't be created. Add a template first.`);
  // "Retainer contract - Northwind Traders.pdf"; titles like "Annual
  // Maintenance Contract" already say so.
  const title = new RegExp(kind, 'i').test(data.title) ? data.title : `${data.title} ${kind}`.trim();
  // An attachment has to carry the pricing, whatever the sender sees on screen.
  const content = await getPdfBase64(
    replacePlaceholders(templateContent, { ...data, costsHidden: false }, false),
    { branding, title: kind === 'proposal' ? data.title : title },
  );
  const name = [title, data.companyName].filter(Boolean).join(' - ');
  return { filename: `${name}.pdf`, content };
}

/** The file uploaded for an external contract, which is the contract itself. */
export async function uploadedContractAttachment(path: string, fileName: string | null | undefined): Promise<PdfAttachment> {
  const { data, error } = await supabase.storage.from('contract-files').download(path);
  if (error || !data) throw new Error("The uploaded contract file couldn't be read");
  if (!(await data.slice(0, 5).text()).startsWith('%PDF-')) {
    throw new Error('Only PDF files can be emailed. Edit the contract and upload it as a PDF.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(data);
  });
  return { filename: fileName || 'contract.pdf', content: dataUrl.split(',')[1] };
}

/** The workspace's letterhead details, whichever member is sending. */
export async function fetchPdfBranding(workspaceUserId: string | null | undefined) {
  const { data, error } = await supabase
    .from('branding_settings')
    .select('support_email, company_name, company_logo_url, primary_color, website_url')
    .eq('user_id', workspaceUserId!)
    .maybeSingle();
  if (error) throw error;
  const letterhead: PdfBranding = {
    companyName: data?.company_name,
    logoUrl: data?.company_logo_url,
    primaryColor: data?.primary_color,
    website: data?.website_url,
    email: data?.support_email,
  };
  return { branding: data, letterhead };
}
