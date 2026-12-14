/** Whether a comment contains a complete @name token, not merely a name prefix. */
export function containsMention(body: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(body);
}
