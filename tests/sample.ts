/** A post with every block kind the booklet prints. */
export const SAMPLE_MD = `Lorem ipsum dolor sit amet, **consectetur adipiscing** elit, sed do *eiusmod tempor incididunt* ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Visit https://example.com/a/very/long/path/that-keeps-going-and-going/forever?with=query&and=more for details.

## A section heading

Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Extraordinarily incomprehensible characteristically counterrevolutionary words.

> A quotation that runs over more than one line so that the rule beside it has some length to it, and then some more words.
>
> A second quoted paragraph.

- First item in a list
- Second item, which is long enough that it has to wrap onto a second line in a narrow booklet column
  - A nested item
1. Ordered
2. List

\`\`\`
function hello() {
  return "a code block with a line that is far too long to fit in the column and must wrap somewhere";
}
\`\`\`

| Name | Value |
|------|------:|
| alpha | 1 |
| beta, which is longer | 22 |

---

![A picture](https://example.com/pic.jpg "The caption under the picture.")

Final paragraph with a line  
break in it.`;

export function longPost(paragraphs: number): string {
  const p =
    "This is a fairly ordinary paragraph of prose, the kind of thing a blog post is mostly made of, with sentences of different lengths and the occasional longer word such as responsibility or characterization. ";
  return Array.from({ length: paragraphs }, (_, i) => `${p.repeat(1 + (i % 3))}(${i + 1})`).join("\n\n");
}
