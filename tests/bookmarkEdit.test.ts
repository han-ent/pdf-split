import { describe, expect, it } from 'vitest';
import {
  addMark,
  canIndent,
  canMoveSibling,
  canOutdent,
  deleteMark,
  indentMark,
  marksFromFlat,
  marksToFlat,
  marksToOutline,
  moveBlockTo,
  moveSibling,
  outdentMark,
  pageHasMark,
  renameMark,
  type EditMark,
} from '../src/lib/bookmarkEdit';

function row(id: string, level: number, title: string, page: number): EditMark {
  return { id, level, title, page };
}

describe('bookmark editor', () => {
  it('inserts in page order and nests beside the following row', () => {
    let marks: EditMark[] = [];
    marks = addMark(marks, 1, '1장 함수', 'a');
    marks = addMark(marks, 5, '2장 미분', 'c');
    marks = addMark(marks, 3, '1.2 극한', 'b');
    expect(marks.map((mark) => [mark.id, mark.level, mark.page])).toEqual([
      ['a', 1, 1],
      ['b', 1, 3],
      ['c', 1, 5],
    ]);

    marks = indentMark(marks, 'b');
    marks = addMark(marks, 2, '1.1 정의', 'a1');
    expect(marks.map((mark) => [mark.id, mark.level, mark.title, mark.page])).toEqual([
      ['a', 1, '1장 함수', 1],
      ['a1', 2, '1.1 정의', 2],
      ['b', 2, '1.2 극한', 3],
      ['c', 1, '2장 미분', 5],
    ]);
  });

  it('renames, clamps the page, and reports pages that already have a bookmark', () => {
    const marks = renameMark(addMark([], 0, 'p.1', 'a', 4), 'a', '서론');
    expect(marks).toEqual([row('a', 1, '서론', 1)]);
    expect(addMark(marks, 99, '끝', 'b', 4).map((mark) => mark.page)).toEqual([1, 4]);
    expect(pageHasMark(marks, 1)).toBe(true);
    expect(pageHasMark(marks, 2)).toBe(false);
  });

  it('indents and outdents a row together with its descendants', () => {
    const flat = [
      row('a', 1, 'A', 1),
      row('b', 1, 'B', 2),
      row('c', 2, 'C', 3),
    ];
    expect(canIndent(flat, 'a')).toBe(false);
    expect(canOutdent(flat, 'a')).toBe(false);
    const indented = indentMark(flat, 'b');
    expect(indented.map((mark) => [mark.id, mark.level])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    expect(outdentMark(indented, 'b').map((mark) => [mark.id, mark.level])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 2],
    ]);
  });

  it('promotes children when a parent is deleted', () => {
    const marks = [
      row('a', 1, 'A', 1),
      row('b', 2, 'B', 2),
      row('c', 3, 'C', 3),
      row('d', 1, 'D', 4),
    ];
    expect(deleteMark(marks, 'b').map((mark) => [mark.id, mark.level])).toEqual([
      ['a', 1],
      ['c', 2],
      ['d', 1],
    ]);
    expect(deleteMark(marks, 'a').map((mark) => [mark.id, mark.level])).toEqual([
      ['b', 1],
      ['c', 2],
      ['d', 1],
    ]);
  });

  it('reorders a row with its descendants and can drag a block', () => {
    const marks = [
      row('a', 1, '1장', 1),
      row('b', 2, '1.1', 2),
      row('c', 1, '2장', 5),
    ];
    expect(canMoveSibling(marks, 'b', 1)).toBe(false);
    expect(canMoveSibling(marks, 'b', -1)).toBe(false);
    expect(moveSibling(marks, 'a', 1).map((mark) => mark.id)).toEqual(['c', 'a', 'b']);
    expect(moveSibling(marks, 'c', -1).map((mark) => [mark.id, mark.level])).toEqual([
      ['c', 1],
      ['a', 1],
      ['b', 2],
    ]);
    expect(moveBlockTo(marks, 'c', 0).map((mark) => mark.id)).toEqual(['c', 'a', 'b']);
    expect(moveBlockTo(marks, 'a', 1).map((mark) => mark.id)).toEqual(['a', 'b', 'c']);
  });

  it('round-trips nested marks through the outline tree', () => {
    const marks = [
      row('a', 1, '강의', 1),
      row('b', 2, '1.1 정의', 1),
      row('c', 3, '보충', 2),
      row('d', 1, '2장', 4),
    ];
    expect(marksFromFlat(marksToFlat(marks), (index) => marks[index].id)).toEqual(marks);
    expect(marksToOutline(marks)).toEqual([
      {
        title: '강의',
        page: 1,
        children: [
          {
            title: '1.1 정의',
            page: 1,
            children: [{ title: '보충', page: 2, children: [] }],
          },
        ],
      },
      { title: '2장', page: 4, children: [] },
    ]);
  });
});
