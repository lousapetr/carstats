/** Smooth-scrolls an element to the top of the viewport. Passed as a callback ref,
 *  it fires once, when the element mounts. */
export function scrollIntoView(el: HTMLElement | null) {
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
