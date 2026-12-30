// The line that keeps a day from the AI: "> [!private]", with or without spaces before and after the >, in capitals or not,
// anywhere in the day. The badge, the menu, the editor (src/lines.js) and the server (PRIVATE in server.py) go by this one
// rule; tests/test_private.py reads the same lines with both.
export const PRIVATE = /^\s*>\s*\[!private\]\s?/i;
export const isPrivate = (text) => text.split(/\r\n?|\n/).some((line) => PRIVATE.test(line));
