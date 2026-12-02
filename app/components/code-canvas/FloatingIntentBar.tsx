import { Show, createEffect, createSignal, on, type JSX } from "solid-js";

import type { CodeObject } from "../../lib/code-canvas/extension";

type FloatingIntentBarProps = {
  draft: string;
  onDraft: (text: string) => void;
  /** The object the question is about; its title travels with the ask. */
  focus: CodeObject | null;
  onClearFocus: () => void;
  /** Bumped by every ask action so the field takes focus with the prefilled words. */
  focusRequest: number;
  /** Resolves to the agent's answer, or to nothing when the question was answered on the map. */
  onSubmit: (prompt: string) => Promise<string>;
  /** Shown above the bar: the answer a question gets on the map. */
  above?: JSX.Element;
};

/**
 * The Latvor intent bar, floating over the canvas: ghost text inside the field,
 * a return icon to send, and no visible label, hint or status line. An ask
 * action on any code object opens it pre-filled with a question about that object.
 */
export function FloatingIntentBar(props: FloatingIntentBarProps) {
  const [answer, setAnswer] = createSignal("");
  const [failed, setFailed] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;

  createEffect(
    on(
      () => props.focusRequest,
      () => {
        setAnswer("");
        inputRef?.focus();
        inputRef?.setSelectionRange(props.draft.length, props.draft.length);
      },
      { defer: true },
    ),
  );

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const prompt = props.draft.trim();
    if (!prompt || busy()) return;
    setBusy(true);
    setFailed(false);
    try {
      setAnswer(await props.onSubmit(prompt));
    } catch (error) {
      setFailed(true);
      setAnswer(error instanceof Error ? error.message : "The question did not go through.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="latvor-intent" data-busy={busy() ? "true" : "false"}>
      {props.above}
      <Show when={answer()}>
        <div class="latvor-intent-answer" role={failed() ? "alert" : "status"} data-failed={failed() ? "true" : "false"}>
          {answer()}
        </div>
      </Show>
      <form class="latvor-intent-bar" onSubmit={submit}>
        <Show when={props.focus}>
          {(focus) => (
            <span class="latvor-intent-focus" data-focus-object={focus().id}>
              <span class="latvor-intent-focus-title">{focus().title}</span>
              <button type="button" class="latvor-intent-focus-clear" aria-label={`Stop asking about ${focus().title}`} onClick={() => props.onClearFocus()}>
                {"×"}
              </button>
            </span>
          )}
        </Show>
        <input
          ref={inputRef}
          class="latvor-intent-input"
          type="text"
          aria-label="Intent"
          placeholder={"Ask or tell Latvor…"}
          value={props.draft}
          onInput={(event) => props.onDraft(event.currentTarget.value)}
          autocomplete="off"
        />
        <button type="submit" class="latvor-intent-send" aria-label="Send" disabled={busy() || !props.draft.trim()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M19 6v6.5a2.5 2.5 0 0 1-2.5 2.5H8.8l2.6 2.6-1.1 1.1L5.8 14.2l4.5-4.5 1.1 1.1-2.6 2.6h7.7a1 1 0 0 0 1-1V6H19Z" />
          </svg>
        </button>
      </form>
    </div>
  );
}
