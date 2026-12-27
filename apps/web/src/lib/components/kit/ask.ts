// Asks the member something before it is done, in the site's own look, in place
// of the browser's grey box:
//
//   if (!(await ask({ title: 'Delete this trip?', yes: 'Delete it', danger: true })))
//     return;
//
// Ask only where Undo cannot bring it back. Where it can: do it, and say so
// with the way back beside it.
import { mount, unmount } from 'svelte';
import AskBox, { type Question } from './AskBox.svelte';

export type { Question };

export function ask(question: Question): Promise<boolean> {
  return new Promise((answered) => {
    const before = document.activeElement;
    const box = mount(AskBox, {
      // In the page's own part, where the kit's paint is.
      target: document.querySelector('#main-content') ?? document.body,
      props: {
        ...question,
        onanswer: (answer) => {
          void unmount(box);
          // The browser gives the focus back by itself where what had it is
          // still there; this is for one that did not.
          if (
            before instanceof HTMLElement &&
            before.isConnected &&
            document.activeElement === document.body
          )
            before.focus({ preventScroll: true });
          answered(answer);
        },
      },
    });
  });
}
