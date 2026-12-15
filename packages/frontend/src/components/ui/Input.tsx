/** Shared text field look. The autofill rules stop browsers tinting saved credentials blue. */
export const inputField = 'rounded-xl border-[1.5px] border-edge bg-input px-3.5 py-2.5 text-sm text-text outline-none transition placeholder:text-text-muted focus:border-accent autofill:shadow-[inset_0_0_0_99px_var(--color-input)] autofill:[-webkit-text-fill-color:var(--color-text)]'

export function Input({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputField} ${className}`} />
}
