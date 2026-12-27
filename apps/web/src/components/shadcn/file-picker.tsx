"use client";
import {
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
export function FilePicker(
  props: {
    accept: string;
    children: (props: { onClick: () => void }) => ReactNode;
  } & (
    | { multiple: true; onChange: (files: File[]) => void }
    | { multiple?: false; onChange: (file: File) => void }
  ),
) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        type="file"
        ref={ref}
        accept={props.accept}
        multiple={props.multiple}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (props.multiple) props.onChange(files);
          else if (files[0]) props.onChange(files[0]);
        }}
      />
      {props.children({ onClick: () => ref.current?.click() })}
    </>
  );
}
type DragState = "idle" | "accept" | "reject";
const Drag = createContext<DragState>("idle");
export function DropIdle({ children }: { children: ReactNode }) {
  return useContext(Drag) === "idle" ? children : null;
}
export function DropAccept({ children }: { children: ReactNode }) {
  return useContext(Drag) === "accept" ? children : null;
}
export function DropReject({ children }: { children: ReactNode }) {
  return useContext(Drag) === "reject" ? children : null;
}
export function VideoDrop({
  accept,
  maxSize,
  onDrop,
  onReject,
  children,
  className,
  "aria-label": label,
}: {
  accept: readonly string[];
  maxSize: number;
  multiple: false;
  onDrop: (files: File[]) => void;
  onReject: (files: { file: File }[]) => void;
  children: ReactNode;
  className: string;
  "aria-label": string;
}) {
  const [state, set] = useState<DragState>("idle");
  function validate(files: File[]) {
    set("idle");
    if (!files.length) return;
    const first = files[0];
    if (
      files.length !== 1 ||
      !first ||
      !accept.includes(first.type) ||
      first.size > maxSize
    )
      onReject(files.map((file) => ({ file })));
    else onDrop(files);
  }
  return (
    <FilePicker accept={accept.join(",")} onChange={(file) => validate([file])}>
      {(props) => (
        <button
          {...props}
          type="button"
          aria-label={label}
          className={className}
          data-accept={state === "accept" || undefined}
          data-reject={state === "reject" || undefined}
          onDragOver={(e) => {
            e.preventDefault();
            const items = e.dataTransfer.items;
            set(
              items.length === 1 && accept.includes(items[0]?.type ?? "")
                ? "accept"
                : "reject",
            );
          }}
          onDragLeave={() => set("idle")}
          onDrop={(e) => {
            e.preventDefault();
            validate(Array.from(e.dataTransfer.files));
          }}
        >
          <Drag.Provider value={state}>{children}</Drag.Provider>
        </button>
      )}
    </FilePicker>
  );
}
