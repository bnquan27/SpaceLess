export const PASSWORD_RULES = 'Từ 8 đến 128 ký tự, có ít nhất 1 chữ hoa, 1 số và 1 ký tự đặc biệt (không phải khoảng trắng).';

export function passwordStrength(password: string) {
  const length = Array.from(password).length;
  const checks = { length: length >= 8 && length <= 128, uppercase: /\p{Lu}/u.test(password), number: /[0-9]/.test(password), special: /[^\p{L}\p{N}\s\p{C}]/u.test(password) };
  const valid = Object.values(checks).every(Boolean);
  const level = !password ? 0 : !valid ? 1 : length >= 12 && /\p{Ll}/u.test(password) ? 3 : 2;
  return { valid, checks, level, label: ['Chưa nhập', 'Yếu', 'Trung bình', 'Mạnh'][level] };
}
