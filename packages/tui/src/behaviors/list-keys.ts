/**
 * Whether a list takes typed letters and Space itself, or leaves them to the app. Every
 * component with typeahead takes these two props, so a key that is not the list's reaches the
 * app's `keys` handler instead.
 * @experimental
 */
interface ListKeysProps {
  /**
   * Whether typed letters move the highlight to an item that starts with them. False leaves
   * letters to the app. True unless set.
   */
  typeahead?: boolean
  /**
   * Whether Space picks, chooses, or checks the highlighted item. False leaves Space to the app.
   * True unless set.
   */
  spaceSelects?: boolean
}

export { type ListKeysProps }
