import { csvCell, formatDate, formatDateTime, toCsv } from './csv';

describe('csv', () => {
  it('escape dấu phẩy, nháy kép và xuống dòng', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('dòng 1\ndòng 2')).toBe('"dòng 1\ndòng 2"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(12.5)).toBe('12.5');
  });

  it('chặn formula injection với chuỗi bắt đầu bằng = + - @', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    // Số âm thật sự (kiểu number) giữ nguyên
    expect(csvCell(-5)).toBe('-5');
  });

  it('toCsv có BOM UTF-8, dòng tiêu đề và CRLF', () => {
    const out = toCsv(
      [
        { header: 'Tên', value: (r: { n: string; v: number }) => r.n },
        { header: 'Giá trị', value: (r) => r.v },
      ],
      [{ n: 'Việc A', v: 1 }],
    );
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe('Tên,Giá trị\r\nViệc A,1\r\n');
  });

  it('định dạng ngày theo giờ Việt Nam', () => {
    // 2026-12-20T18:30Z = 01:30 ngày 21/12 giờ VN
    expect(formatDate(new Date('2026-12-20T18:30:00Z'))).toBe('21/12/2026');
    expect(formatDateTime('2026-12-20T18:30:00Z')).toBe('21/12/2026 01:30');
    expect(formatDate(null)).toBe('');
    expect(formatDate('không phải ngày')).toBe('');
  });
});
