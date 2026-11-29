// A drag that starts on something that handles its own dragging belongs to
// that thing: an element marked data-no-gesture (a map, a carousel, a sheet),
// or a block that can still scroll sideways the way the finger moves, such as
// server text wider than a phone screen. The page swipe leaves those alone.
export function isGestureClaimed(
  target: EventTarget | null,
  deltaX: number,
): boolean {
  const element = target as Element | null;
  if (!element) return false;
  if (element.closest?.("[data-no-gesture]")) return true;
  let node: Element | null = element.nodeType === 1 ? element : null;
  while (node && node !== document.body) {
    if (
      node.scrollWidth > node.clientWidth + 1 &&
      canScrollToward(node, deltaX)
    ) {
      const overflow = getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
    node = node.parentElement;
  }
  return false;
}

// A finger moving right scrolls a block back toward its start.
const canScrollToward = (node: Element, deltaX: number) =>
  deltaX > 0
    ? node.scrollLeft > 0
    : node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
