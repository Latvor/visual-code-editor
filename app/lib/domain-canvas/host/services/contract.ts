/**
 * The one part of the Latvor Atlas host contract that is not copied byte for byte.
 *
 * The host's `Snapshot` is a zod-validated room snapshot with many fields. Extensions receive it
 * in `DomainCanvasContext.snapshot`, but the live Code extension reads code from its own measured
 * source, never from the snapshot. So this stand-in is the widest object type: the host's full
 * snapshot is assignable to it, and an extension typed against it is assignable to the host's
 * `DomainCanvasExtension`.
 */
export type Snapshot = object;
