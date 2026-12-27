import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { AmcTermsInput } from '@/hooks/useAmcs';

interface AmcTermsFieldsProps {
  value: AmcTermsInput;
  onChange: (value: AmcTermsInput) => void;
  canViewFinancials: boolean;
}

export function AmcTermsFields({ value, onChange, canViewFinancials }: AmcTermsFieldsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="amc-hours">Included hours a year</Label>
        <Input
          id="amc-hours"
          type="number"
          min="0.25"
          step="0.25"
          placeholder="e.g. 36"
          value={value.included_hours}
          onChange={(e) => onChange({ ...value, included_hours: e.target.value })}
        />
        <p className="text-xs text-muted-foreground">Unused hours don't carry over.</p>
      </div>
      {canViewFinancials && (
        <div className="space-y-2">
          <Label htmlFor="amc-rate">Rate for extra hours (₹ an hour)</Label>
          <Input
            id="amc-rate"
            type="number"
            min="0"
            step="0.01"
            placeholder="e.g. 2500"
            value={value.extra_hour_rate}
            onChange={(e) => onChange({ ...value, extra_hour_rate: e.target.value })}
          />
          <p className="text-xs text-muted-foreground">Used when you invoice extra work.</p>
        </div>
      )}
    </div>
  );
}
