import { EyeOff } from 'lucide-react';

/** Stands in for a pricing editor when the person can't see the saved amounts. */
export function HiddenAmountsNote() {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
      <EyeOff className="mt-0.5 h-4 w-4 shrink-0" />
      <p>Pricing is hidden because you don't have financial access. It stays as it is when you save.</p>
    </div>
  );
}
