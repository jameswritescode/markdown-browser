import { chmodSync } from "node:fs";
import { afterEach, expect, test } from "vitest";
import { makeFiles, openPage, type Page, readFile, sleep } from "./page.ts";

let page: Page;
afterEach(() => page?.close());

const BOXES = `[...document.querySelectorAll('.tab-pane:not(.background) .markdown-body input[type=checkbox]')]`;
const RAW = `<input type="checkbox">\n<input class="task-list-item-checkbox" type="checkbox" data-task="9">\n`;

test("a click on a task box changes the file", async () => {
  const file = "build/page-files/tasks/doc.md";
  makeFiles({
    "build/page-files/tasks/": "",
    [file]: `# Tasks\n\n- [ ] one\n- [x] two\n- [ ] three\n\n${RAW}`,
  });
  page = await openPage({ args: [file], width: 900, height: 500 });
  // The two boxes from raw HTML are not task boxes. No task has the number 9.
  await expect
    .poll(() => page.eval(`${BOXES}.map((b) => [b.checked, b.disabled])`))
    .toEqual([
      [false, false],
      [true, false],
      [false, false],
      [false, false],
      [false, false],
    ]);
  await page.shot("1-open");

  // Three clicks in one turn: the second and the third go out before the reply to the first.
  await page.eval(`[0, 2, 1].forEach((n) => ${BOXES}[n].click())`);
  await expect
    .poll(() => readFile(file))
    .toBe(`# Tasks\n\n- [x] one\n- [ ] two\n- [x] three\n\n${RAW}`);
  await expect
    .poll(() =>
      page.eval(
        `[${BOXES}.slice(0, 3).map((b) => b.checked), document.querySelector('.link-notice')?.textContent ?? null]`,
      ),
    )
    .toEqual([[true, false, true], null]);
  await page.shot("2-ticked");

  await page.click('input[data-task="0"]');
  await expect
    .poll(() => readFile(file))
    .toBe(`# Tasks\n\n- [ ] one\n- [ ] two\n- [x] three\n\n${RAW}`);
  // The box does not keep the focus, so the page down key does not toggle it.
  expect(await page.eval(`document.activeElement?.tagName`)).not.toBe("INPUT");
  // Also not when the box has the focus all the same.
  expect(await page.eval(`(${BOXES}[1].focus(), document.activeElement?.tagName)`)).toBe("INPUT");
  await page.key(" ");
  await page.click(".markdown-body input:not([data-task])");
  await page.click('.markdown-body input[data-task="9"]');
  await sleep(700);
  expect(readFile(file)).toBe(`# Tasks\n\n- [ ] one\n- [ ] two\n- [x] three\n\n${RAW}`);
  expect(await page.eval(`document.querySelector('.link-notice')?.textContent ?? null`)).toBe(null);
  expect(page.log.filter((line) => line.startsWith("console.error"))).toEqual([]);
});

test("mdb does not change a box when the file changed behind the page", async () => {
  const file = "build/page-files/tasks-stale/doc.md";
  makeFiles({ "build/page-files/tasks-stale/": "", [file]: "- [ ] one\n- [ ] two\n" });
  page = await openPage({ args: [file], width: 900, height: 500 });
  await expect.poll(() => page.eval(`${BOXES}.map((b) => b.disabled)`)).toEqual([false, false]);
  // The page ticks box 1 itself, so the reader has an old stamp when the click on box 0 comes.
  // The note goes away when the reader shows the file again, so an observer keeps its text.
  await page.eval(`(async () => {
    window.NOTES = [];
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node.classList?.contains('link-notice')) window.NOTES.push(node.textContent);
    }).observe(document.querySelector('.markdown-body'), { childList: true, subtree: true });
    const path = location.pathname.replace(/dist\\/page\\/index.html$/, '') + '${file}';
    const doc = await window.mdb.render(path);
    await window.mdb.toggleTask(path, doc.stamp, doc.tasks[1], true);
    ${BOXES}[0].click();
  })()`);
  await expect.poll(() => page.eval(`window.NOTES`)).toEqual(["The file changed. Try again."]);
  await expect.poll(() => page.eval(`${BOXES}.map((b) => b.checked)`)).toEqual([false, true]);
  expect(readFile(file)).toBe("- [ ] one\n- [x] two\n");
});

test("a render that started before a click does not show the box as it was", async () => {
  const file = "build/page-files/tasks-cross/doc.md";
  makeFiles({ "build/page-files/tasks-cross/": "", [file]: "- [ ] one\n- [ ] two\n" });
  page = await openPage({ args: [file], width: 900, height: 500 });
  await expect.poll(() => page.eval(`${BOXES}.map((b) => b.disabled)`)).toEqual([false, false]);
  // The reader asks for a render, and the click comes before the reply. The main process reads
  // the file for the render before the toggle writes it. STATES gets box 0 of each render.
  await page.eval(`(() => {
    window.STATES = [];
    new MutationObserver(() => {
      const box = ${BOXES}[0];
      if (box) window.STATES.push(box.checked);
    }).observe(document.querySelector('.markdown-body'), { childList: true });
    window.mdbTest.changed(location.pathname.replace(/dist\\/page\\/index.html$/, '') + '${file}');
    ${BOXES}[0].click();
  })()`);
  await expect.poll(() => readFile(file)).toBe("- [x] one\n- [ ] two\n");
  await expect.poll(() => page.eval(`window.STATES.length > 0`)).toBe(true);
  await sleep(700);
  expect(await page.eval(`window.STATES.includes(false)`)).toBe(false);
  expect(await page.eval(`${BOXES}.map((b) => b.checked)`)).toEqual([true, false]);
});

test("mdb says when it cannot write to the file", async () => {
  const file = "build/page-files/tasks-locked/doc.md";
  makeFiles({ "build/page-files/tasks-locked/": "", [file]: "- [ ] one\n" });
  chmodSync(file, 0o444);
  page = await openPage({ args: [file], width: 900, height: 500 });
  await expect.poll(() => page.eval(`${BOXES}.map((b) => b.disabled)`)).toEqual([false]);
  await page.click('input[data-task="0"]');
  await expect
    .poll(() =>
      page.eval(`[${BOXES}[0].checked, document.querySelector('.link-notice')?.textContent]`),
    )
    .toEqual([false, "Cannot write to the file."]);
  // The note is after the text of the item, not between the box and the text.
  expect(await page.eval(`${BOXES}[0].parentElement.textContent`)).toBe(
    " oneCannot write to the file.",
  );
  expect(readFile(file)).toBe("- [ ] one\n");
  await page.shot("3-refused");
});

test("the boxes of a stdin document stay disabled", async () => {
  page = await openPage({ args: ["test/fixtures/pages/showcase.md"], width: 900, height: 500 });
  await expect.poll(() => page.eval("document.title")).toBe("Markdown showcase");
  await page.eval(
    `window.mdbRemote.open({ path: 'stdin:title:Tasks', root: location.pathname.replace(/dist\\/page\\/index.html$/, '') + 'test/fixtures/pages', heading: null, mode: 'tab', content: { key: 'stdin:title:Tasks', text: '- [ ] a\\n- [x] b\\n', title: 'Tasks' } }).then((x) => x.result)`,
  );
  await expect
    .poll(() => page.eval(`${BOXES}.map((b) => [b.checked, b.disabled])`))
    .toEqual([
      [false, true],
      [true, true],
    ]);
});
