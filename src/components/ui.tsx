/**
 * Small building blocks styled from the design tokens in src/index.css
 * (2026 redesign, design-reference/README.md): rounded buttons and inputs
 * (16 / 14 px), cards, form fields, skeletons, status pills.
 */
import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, Check, Loader2 } from 'lucide-react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'whatsapp' | 'coral' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
};

/** Button look, shared by <button>, <a> and router <Link>. */
export function buttonClass(variant: ButtonProps['variant'] = 'primary', size: ButtonProps['size'] = 'md', block?: boolean) {
  return cx(
    'inline-flex items-center justify-center gap-2 font-bold select-none text-center',
    'transition-[background-color,color,border-color,box-shadow] duration-150 ease-standard',
    'disabled:cursor-not-allowed',
    size === 'md' ? 'min-h-[54px] rounded-button px-5 py-2 text-base' : 'min-h-11 rounded-control px-4 py-1.5 text-sm',
    block && 'w-full',
    variant === 'primary' &&
      'bg-action text-on-primary shadow-action [&:not(:disabled)]:hover:bg-action-hover [&:not(:disabled)]:active:bg-action-hover disabled:bg-surface-muted disabled:text-muted-foreground disabled:shadow-none',
    // Soft blue fill (Back, second actions).
    variant === 'secondary' &&
      'bg-surface-muted text-action-strong [&:not(:disabled)]:hover:bg-action-tint [&:not(:disabled)]:active:bg-action-tint disabled:text-muted-foreground',
    variant === 'outline' &&
      'border-[1.5px] border-border-strong bg-surface text-action-strong [&:not(:disabled)]:hover:bg-action-tint [&:not(:disabled)]:active:bg-action-tint disabled:text-muted-foreground',
    variant === 'whatsapp' &&
      'bg-tone-green text-on-tone-green [&:not([aria-disabled=true])]:hover:brightness-95 aria-disabled:opacity-60',
    variant === 'coral' && 'bg-tone-coral text-on-tone-coral [&:not(:disabled)]:hover:brightness-95 disabled:opacity-60',
    variant === 'ghost' && 'text-action [&:not(:disabled)]:hover:bg-action-tint [&:not(:disabled)]:active:bg-action-tint disabled:text-muted-foreground',
    variant === 'danger' &&
      'border border-destructive/40 bg-surface text-destructive [&:not(:disabled)]:hover:bg-destructive-tint [&:not(:disabled)]:active:bg-destructive-tint disabled:opacity-60',
  );
}

/** Rounded button (16px corners, 54px tall); hover/press change colour only (no movement). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, block, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(buttonClass(variant, size, block), className)}
      {...rest}
    >
      {loading ? <Loader2 className="size-5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function Card({ className, children, as: As = 'div' }: { className?: string; children: ReactNode; as?: 'div' | 'section' | 'li' }) {
  return <As className={cx('rounded-card border border-border bg-surface', className)}>{children}</As>;
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null; trailing?: ReactNode };

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, trailing, className, ...rest }, ref) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-2 block text-sm font-bold text-foreground">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cx(
            'h-[52px] w-full rounded-control border-[1.5px] bg-surface px-4 text-base text-foreground placeholder:text-muted-foreground',
            'transition-[border-color,box-shadow] duration-150 outline-none focus:border-action focus:ring-1 focus:ring-action',
            error ? 'border-destructive' : 'border-border-strong',
            trailing ? 'pr-12' : '',
          )}
          {...rest}
        />
        {trailing && <div className="absolute inset-y-0 right-2 flex items-center">{trailing}</div>}
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && <FieldError id={`${id}-err`}>{error}</FieldError>}
    </div>
  );
});

/** Native <select> styled like Field (best on phones: uses the OS picker). */
export function SelectField({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-2 block text-sm font-bold text-foreground">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-[52px] w-full rounded-control border-[1.5px] border-border-strong bg-surface px-3 text-base text-foreground outline-none focus:border-action focus:ring-1 focus:ring-action"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm font-medium text-destructive">
      <AlertCircle className="mt-px size-4 shrink-0" aria-hidden />
      {children}
    </p>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} aria-hidden />;
}

/** Friendly inline message box. */
export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'error' | 'success'; children: ReactNode; action?: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cx(
        'flex items-start gap-3 rounded-xl border px-4 py-3 text-base animate-fade-in',
        tone === 'error' && 'border-destructive/30 bg-destructive-tint text-foreground',
        tone === 'info' && 'border-transparent bg-action-tint text-navy',
        tone === 'success' && 'border-gradient-end/30 bg-status-progress-bg text-foreground',
      )}
    >
      {tone === 'error' ? (
        <AlertCircle className="mt-0.5 size-[18px] shrink-0 text-destructive" aria-hidden />
      ) : tone === 'success' ? (
        <Check className="mt-0.5 size-[18px] shrink-0 text-gradient-end" aria-hidden />
      ) : (
        <AlertCircle className="mt-0.5 size-[18px] shrink-0 text-action" aria-hidden />
      )}
      <div className="flex-1">{children}</div>
      {action}
    </div>
  );
}

export type Status = 'available' | 'taken' | 'inProgress' | 'done' | 'passed' | 'noShow' | 'blocked';

/** Status pill used everywhere a slot state is shown. Text + colour + icon. */
export function StatusPill({ status, label, className }: { status: Status; label: string; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap',
        status === 'available' && 'bg-status-available-bg text-status-available-fg ring-1 ring-status-available-border',
        (status === 'taken' || status === 'blocked') && 'bg-status-taken-bg text-status-taken-fg',
        status === 'inProgress' && 'bg-tone-teal text-on-tone-teal',
        status === 'done' && 'bg-tone-green text-on-tone-green',
        status === 'passed' && 'bg-status-done-bg text-status-done-fg ring-1 ring-border-strong',
        status === 'noShow' && 'bg-tone-coral text-on-tone-coral',
        className,
      )}
    >
      {status === 'inProgress' && <PulseDot />}
      {status === 'done' && <Check className="size-3.5" aria-hidden />}
      {label}
    </span>
  );
}

export function PulseDot({ className }: { className?: string }) {
  return (
    <span className={cx('relative inline-flex size-2', className)} aria-hidden>
      <span className="absolute inline-flex size-full rounded-full bg-status-progress-dot animate-live-ping" />
      <span className="relative inline-flex size-2 rounded-full bg-status-progress-dot" />
    </span>
  );
}

/** iOS-style switch, keyboard accessible. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-250',
        checked ? 'bg-action' : 'bg-border-strong',
        disabled && 'opacity-50',
      )}
    >
      <span
        className={cx(
          'inline-block size-5 rounded-full bg-surface transition-transform duration-150 ease-out-cubic',
          checked ? 'translate-x-6' : 'translate-x-1',
        )}
      />
    </button>
  );
}

/** Segmented control (tabs). */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: ReactNode }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex rounded-control bg-surface-muted p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'min-h-10 rounded-[10px] px-3.5 text-sm font-bold transition-[background-color,color] duration-150',
            value === o.value ? 'bg-surface text-action-strong shadow-card' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Accent pairs (background / text) from the design, for avatars, icon tiles and badges. */
export const TONES = {
  blue: 'bg-tone-blue text-on-tone-blue',
  teal: 'bg-tone-teal text-on-tone-teal',
  amber: 'bg-tone-amber text-on-tone-amber',
  violet: 'bg-tone-violet text-on-tone-violet',
  coral: 'bg-tone-coral text-on-tone-coral',
  green: 'bg-tone-green text-on-tone-green',
} as const;
export type Tone = keyof typeof TONES;
/** Solid strip colour per tone (card top edges). */
export const TONE_EDGE: Record<Tone, string> = {
  blue: 'border-t-on-tone-blue',
  teal: 'border-t-on-tone-teal',
  amber: 'border-t-on-tone-amber',
  violet: 'border-t-on-tone-violet',
  coral: 'border-t-on-tone-coral',
  green: 'border-t-on-tone-green',
};
const TONE_ORDER: Tone[] = ['blue', 'violet', 'teal', 'amber', 'coral', 'green'];

/** The same name always gets the same accent colour. */
export const toneFor = (key: string): Tone => {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONE_ORDER[h % TONE_ORDER.length];
};

/** Square tile with an icon, in one of the accent pairs. */
export function IconTile({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center', TONES[tone], className ?? 'size-10 rounded-tile')}>
      {children}
    </span>
  );
}

/** Badge with initials (or an SD grade number): rounded square in an accent colour. */
export function Avatar({ text, size = 'md', muted, tone }: { text: string; size?: 'sm' | 'md' | 'lg' | 'xl'; muted?: boolean; tone?: Tone }) {
  return (
    <span
      aria-hidden
      className={cx(
        'inline-flex shrink-0 items-center justify-center font-extrabold',
        muted ? 'bg-surface-muted text-muted-foreground' : TONES[tone ?? 'blue'],
        size === 'sm' && 'size-9 rounded-tile text-xs',
        size === 'md' && 'size-11 rounded-control text-sm',
        size === 'lg' && 'size-12 rounded-control text-[15px]',
        size === 'xl' && 'size-[52px] rounded-xl text-base',
      )}
    >
      {text}
    </span>
  );
}
