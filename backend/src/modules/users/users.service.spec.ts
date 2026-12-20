import { generateTemporaryPassword } from './users.service';

describe('generateTemporaryPassword', () => {
  it('dài 12 ký tự, đủ chữ hoa, chữ thường, số, ký tự đặc biệt', () => {
    for (let i = 0; i < 200; i++) {
      const pw = generateTemporaryPassword();
      expect(pw).toHaveLength(12);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[0-9]/);
      expect(pw).toMatch(/[@#$%&*!]/);
    }
  });

  it('không trùng lặp giữa các lần sinh', () => {
    const set = new Set(Array.from({ length: 500 }, generateTemporaryPassword));
    expect(set.size).toBe(500);
  });
});
