// For the tests about words: every piece of text in a file of the site.
import { parse } from 'svelte/compiler';
import ts from 'typescript';

/** What an attribute holds that nobody reads. */
const CODE =
  /^(class|id|for|name|type|role|rel|href|src|style|data-.*|aria-(controls|describedby|labelledby|live|current))$/u;

/** All of a file's text: in its page and in its code, with no comments.
 * `read` leaves out what no member reads: classes, addresses, imports. */
export function textsOf(name: string, source: string, read = false): string[] {
  const found: string[] = [];
  if (name.endsWith('.svelte')) {
    const { fragment, instance, module } = parse(source, { modern: true });
    JSON.stringify([fragment, instance, module], (key, value) => {
      // A comment is kept beside the code it stands by.
      if (key === 'leadingComments' || key === 'trailingComments') return;
      if (value?.type === 'Comment') return;
      if (read && value?.type === 'ImportDeclaration') return;
      if (read && value?.type === 'Attribute' && CODE.test(value.name)) return;
      if (value?.type === 'Text') found.push(value.data);
      if (value?.type === 'Literal') found.push(String(value.value));
      if (value?.type === 'TemplateElement') found.push(value.value.cooked);
      return value;
    });
  } else if (name.endsWith('.ts')) {
    const walk = (node: ts.Node): void => {
      if (read && ts.isImportDeclaration(node)) return;
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
        found.push(node.text);
      ts.forEachChild(node, walk);
    };
    walk(ts.createSourceFile(name, source, ts.ScriptTarget.Latest));
  } else found.push(source.replace(/<!--.*?-->|\/\*.*?\*\//gsu, ''));
  return found;
}
