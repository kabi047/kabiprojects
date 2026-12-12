import { useEffect, useRef, useState } from "react";

/**
 * In-app replacements for alert / confirm / prompt.
 * (window.prompt doesn't exist in Electron, and native dialogs look out of place on Android.)
 */
type Req =
  | { kind: "alert"; message: string; resolve: () => void }
  | { kind: "confirm"; message: string; okLabel?: string; resolve: (v: boolean) => void }
  | { kind: "prompt"; message: string; value: string; resolve: (v: string | null) => void };

let push: ((r: Req) => void) | null = null;
const queue: Req[] = [];

function enqueue(r: Req) {
  if (push) push(r);
  else queue.push(r);
}

export const notify = (message: string) => new Promise<void>((resolve) => enqueue({ kind: "alert", message, resolve }));
export const ask = (message: string, value = "") =>
  new Promise<string | null>((resolve) => enqueue({ kind: "prompt", message, value, resolve }));
export const confirmBox = (message: string, okLabel?: string) =>
  new Promise<boolean>((resolve) => enqueue({ kind: "confirm", message, okLabel, resolve }));

export function DialogHost() {
  const [items, setItems] = useState<Req[]>([]);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ok = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    push = (r) => setItems((xs) => [...xs, r]);
    if (queue.length) setItems((xs) => [...xs, ...queue.splice(0)]);
    return () => {
      push = null;
    };
  }, []);

  const cur = items[0];
  useEffect(() => {
    if (!cur) return;
    if (cur.kind === "prompt") {
      setValue(cur.value);
      setTimeout(() => input.current?.select(), 0);
    } else setTimeout(() => ok.current?.focus(), 0);
  }, [cur]);

  if (!cur) return null;
  const done = (result: "ok" | "cancel") => {
    if (cur.kind === "alert") cur.resolve();
    else if (cur.kind === "confirm") cur.resolve(result === "ok");
    else cur.resolve(result === "ok" ? value : null);
    setItems((xs) => xs.slice(1));
  };

  return (
    <div className="modal-backdrop dialog-layer" onClick={() => done("cancel")}>
      <form
        className="modal small-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          done("ok");
        }}
        onKeyDown={(e) => e.key === "Escape" && done("cancel")}
      >
        <p className="dialog-message">{cur.message}</p>
        {cur.kind === "prompt" && (
          <input ref={input} className="dialog-input" value={value} onChange={(e) => setValue(e.target.value)} />
        )}
        <div className="row end">
          {cur.kind !== "alert" && (
            <button type="button" className="btn" onClick={() => done("cancel")}>
              Cancel
            </button>
          )}
          <button ref={ok} type="submit" className="btn primary">
            {cur.kind === "confirm" ? cur.okLabel ?? "OK" : "OK"}
          </button>
        </div>
      </form>
    </div>
  );
}
