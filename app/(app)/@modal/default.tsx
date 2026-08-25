// Nothing to show in the modal slot for a URL that is not /settings.
//
// Required, not optional: on a hard load Next cannot recover a named slot's
// active state, and a named slot without a default errors rather than
// rendering nothing.
export default function Default() {
  return null;
}
