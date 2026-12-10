import { passwordStrength, PASSWORD_RULES } from '@/lib/password-policy';

export function PasswordStrength({ password, id }: { password: string; id: string }) {
  const { level, label, checks } = passwordStrength(password);
  const color = level === 1 ? 'bg-[#e995a3]' : level === 2 ? 'bg-[#e4c47a]' : level === 3 ? 'bg-ui-signal' : 'bg-ui-edge';
  const missing=[!checks.length && '8–128 ký tự',!checks.uppercase && 'chữ hoa',!checks.number && 'số',!checks.special && 'ký tự đặc biệt'].filter(Boolean);
  return <div id={id} className="mt-3 space-y-2 text-xs leading-5 text-ui-secondary">
    <div className="flex items-center justify-between gap-3"><span>Độ mạnh mật khẩu</span><span className="font-semibold text-ui-ink" aria-live="polite">{label}</span></div>
    <div role="meter" aria-label="Độ mạnh mật khẩu" aria-valuemin={0} aria-valuemax={3} aria-valuenow={level} aria-valuetext={label} className="flex gap-1.5">{[1,2,3].map(value=><span key={value} aria-hidden="true" className={`h-1.5 flex-1 rounded-full ${level >= value ? color : 'bg-ui-edge'}`}/>)}</div>
    <p>{PASSWORD_RULES} Mức Trung bình trở lên được chấp nhận.</p>
    {password && <p>{missing.length ? `Còn thiếu: ${missing.join(', ')}.` : 'Đã đủ điều kiện đặt mật khẩu.'}</p>}
  </div>;
}
