import { EDITED_SINCE_BANNER_TEXT } from "./model";

export type EditedSinceBannerProps = {
  readonly oldFingerprint: string;
  readonly newFingerprint: string;
};

/**
 * Rendered ahead of any line text whenever an anchor is edited or a stale/broken
 * figure's fingerprints differ (gate A10).
 */
export function EditedSinceBanner(props: EditedSinceBannerProps) {
  return (
    <div class="toolkit-edited-banner" role="alert" data-edited-since="true">
      <strong>{EDITED_SINCE_BANNER_TEXT}</strong>
      <div class="toolkit-edited-fingerprints">
        <span data-old-fingerprint={props.oldFingerprint}>
          Before: {props.oldFingerprint.slice(0, 12)}
        </span>
        {" \u2192 "}
        <span data-new-fingerprint={props.newFingerprint}>
          Current: {props.newFingerprint.slice(0, 12)}
        </span>
      </div>
    </div>
  );
}
