import { describe, expect, it } from 'vitest';
import {
  addMark,
  canIndent,
  canMoveSibling,
  canOutdent,
  deleteMark,
  dropGap,
  gapFromBands,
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

  it('drops before a row on its upper half and after it on its lower half', () => {
    const marks = ['A', 'B', 'C', 'D', 'E'].map((title, index) => row(title, 1, title, index + 1));
    const rows = [0, 1, 2, 3, 4].map((index) => ({ top: index * 40, bottom: index * 40 + 40 }));
    const beforeC = dropGap(90, rows);
    const afterC = dropGap(110, rows);
    expect(beforeC).toBe(2);
    expect(afterC).toBe(3);
    expect(moveBlockTo(marks, 'E', beforeC).map((mark) => mark.id)).toEqual(['A', 'B', 'E', 'C', 'D']);
    expect(moveBlockTo(marks, 'A', afterC).map((mark) => mark.id)).toEqual(['B', 'C', 'A', 'D', 'E']);
    expect(dropGap(-20, rows)).toBe(0);
    expect(dropGap(rows[4].bottom + 30, rows)).toBe(5);
    expect(moveBlockTo(marks, 'E', 0).map((mark) => mark.id)).toEqual(['E', 'A', 'B', 'C', 'D']);
    expect(moveBlockTo(marks, 'A', 5).map((mark) => mark.id)).toEqual(['B', 'C', 'D', 'E', 'A']);
  });

  it('moves downward using cached rows and lands after a parent subtree', () => {
    const flat = [
      row('A', 1, 'A', 1),
      row('B', 1, 'B', 2),
      row('C', 1, 'C', 3),
      row('C1', 2, 'C1', 4),
    ];
    const bands = [
      { index: 1, top: 40, bottom: 80 },
      { index: 2, top: 80, bottom: 120 },
      { index: 3, top: 120, bottom: 160 },
    ];
    expect(gapFromBands(70, bands, flat)).toBe(2);
    expect(moveBlockTo(flat, 'A', gapFromBands(70, bands, flat)).map((mark) => mark.id)).toEqual(['B', 'A', 'C', 'C1']);
    const afterParent = gapFromBands(110, bands, flat);
    expect(afterParent).toBe(4);
    const moved = moveBlockTo(flat, 'A', afterParent);
    expect(moved.map((mark) => [mark.id, mark.level])).toEqual([
      ['B', 1],
      ['C', 1],
      ['C1', 2],
      ['A', 1],
    ]);
    const bottom = [
      { index: 0, top: 0, bottom: 40 },
      { index: 2, top: 80, bottom: 120 },
    ];
    expect(gapFromBands(200, bottom, flat)).toBe(4);
    expect(moveBlockTo(flat, 'B', 4).map((mark) => mark.id)).toEqual(['A', 'C', 'C1', 'B']);
  });

  it('does not make the following child belong to a row dropped above a section', () => {
    const marks = [
      row('intro', 1, '서론', 1),
      row('old', 2, '기존 2.1', 2),
      row('end', 1, '결론', 8),
    ];
    const above = moveBlockTo(marks, 'end', 0);
    expect(above.map((mark) => [mark.title, mark.level])).toEqual([
      ['결론', 1],
      ['서론', 1],
      ['기존 2.1', 2],
    ]);
    expect(marksToOutline(above)).toEqual([
      { title: '결론', page: 8, children: [] },
      { title: '서론', page: 1, children: [{ title: '기존 2.1', page: 2, children: [] }] },
    ]);
    const between = moveBlockTo(marks, 'end', 1);
    expect(between.map((mark) => [mark.title, mark.level])).toEqual([
      ['서론', 1],
      ['결론', 2],
      ['기존 2.1', 2],
    ]);
  });

  it('keeps an XYZ destination until the page changes', () => {
    const loaded = marksFromFlat(
      [{ level: 1, title: '강의', page: 2, dest: { name: 'XYZ', args: [72, 700, null] } }],
      () => 'a',
    );
    expect(marksToOutline(loaded)[0].dest).toEqual({ name: 'XYZ', args: [72, 700, null] });
    expect(marksToOutline([{ ...loaded[0], page: 4 }])[0].dest).toBeUndefined();
  });

  it('round-trips nested marks through the outline tree', () => {
    const marks = [
      row('a', 1, '강의', 1),
      row('b', 2, '1.1 정의', 1),
      row('c', 3, '보충', 2),
      row('d', 1, '2장', 4),
    ];
    expect(marksFromFlat(marksToFlat(marks), (index) => marks[index].id)).toEqual(
      marks.map((mark) => ({ ...mark, sourcePage: mark.page })),
    );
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
