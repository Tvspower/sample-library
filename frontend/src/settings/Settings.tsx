import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent } from "react";
import { TaggerSetting } from "../analysis/TaggerSetting";
import type { useAnalysis } from "../analysis/useAnalysis";
import type { Import } from "../api/client";
import { ImportPanel } from "../imports/ImportPanel";
import { SharedLibrarySetting } from "../shared/SharedLibrarySetting";
import type { SharedLibrary } from "../shared/useSharedLibrary";
import { BackgroundSettings } from "./BackgroundSettings";
import { FeedbackSetting } from "./FeedbackSetting";
import { FlStudioFolderSetting } from "./FlStudioFolderSetting";
import { HotkeySetting } from "./HotkeySetting";
import { MatchSetting } from "./MatchSetting";
import { PlaybackSettings } from "./PlaybackSettings";
import { BUTTON, SettingGroup } from "./Setting";
import { VersionSetting } from "./VersionSetting";

interface Props {
  imports: Import[];
  shared: SharedLibrary;
  tagging: ReturnType<typeof useAnalysis>;
  running: boolean;
  problem: string | null;
  onRun: (action: () => Promise<Import | null>) => Promise<void>;
  onUpdateFound: () => void;
  onClose: () => void;
}

/** Takes the place of the list of sounds in the full window. */
export function Settings({
  imports,
  shared,
  tagging,
  running,
  problem,
  onRun,
  onUpdateFound,
  onClose,
}: Props) {
  const closeWithEsc = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      closeWithEsc(event);
    };
    window.addEventListener("keydown", listener);
    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, []);

  return (
    <main className="motion-safe:animate-arrive min-w-0 flex-1 overflow-y-auto px-7 py-5.5">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Settings</h2>
        <button onClick={onClose} className={BUTTON}>
          Close
        </button>
      </div>
      <SettingGroup title="Klank’s library">
        <SharedLibrarySetting {...shared} />
      </SettingGroup>
      <SettingGroup title="Sound folders">
        <ImportPanel imports={imports} running={running} problem={problem} onRun={onRun} />
        <TaggerSetting
          analysis={tagging.analysis}
          error={tagging.error}
          onChange={tagging.update}
        />
      </SettingGroup>
      <SettingGroup title="Playing sounds">
        <PlaybackSettings />
      </SettingGroup>
      {isTauri() && (
        <>
          <SettingGroup title="DAW">
            <HotkeySetting />
            <FlStudioFolderSetting />
            <MatchSetting />
          </SettingGroup>
          <SettingGroup title="App">
            <BackgroundSettings />
            <FeedbackSetting />
            <VersionSetting onUpdateFound={onUpdateFound} />
          </SettingGroup>
        </>
      )}
    </main>
  );
}
