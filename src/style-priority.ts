export function stylePriority(style: CSSStyleDeclaration, property: string): string | undefined {
  // Some DOM implementations return an empty string for unsupported style members.
  return typeof style.getPropertyPriority === 'function' ? style.getPropertyPriority(property) : undefined;
}
