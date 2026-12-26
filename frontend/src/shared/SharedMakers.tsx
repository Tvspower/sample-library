import { useRef, useState } from "react";
import { errorMessage, fetchSharedMakers, type SharedMaker } from "../api/client";
import { BUTTON } from "../settings/Setting";
import { TextDialog } from "../settings/TextDialog";

/** A button that opens the names of everyone who made sounds for the free library. */
export function SharedMakers() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [makers, setMakers] = useState<SharedMaker[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const open = () => {
    dialog.current?.showModal();
    fetchSharedMakers()
      .then((found) => {
        setMakers(found);
        setProblem(null);
      })
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      });
  };

  return (
    <>
      <button onClick={open} className={BUTTON}>
        Who made them
      </button>
      <TextDialog title="Who made these sounds" dialog={dialog}>
        <p className="text-soft">
          Thank you to everyone who shared their sounds. A license that starts with CC-BY asks you
          to name the maker when you release a song. “Save credits” in a collection writes that text
          for you.
        </p>
        {problem && (
          <p role="alert" className="text-red-400">
            {problem}
          </p>
        )}
        <ul className="flex flex-col gap-1.5">
          {makers.map(({ author, license_id, sounds }) => (
            <li key={`${author ?? ""} ${license_id ?? ""}`} className="flex gap-3">
              <span className="min-w-0 flex-1 break-words">{author ?? "Unknown"}</span>
              <span className="text-dim">
                {sounds.toLocaleString("en")} · {license_id ?? "License unknown"}
              </span>
            </li>
          ))}
        </ul>
      </TextDialog>
    </>
  );
}
