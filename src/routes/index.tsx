import { ToolcraftApp } from "@/toolcraft/runtime/react";

import { appSchema } from "../app/app-schema";
import { DitherRenderer, exportDitherImage } from "../app/dither-renderer";

/** New random silk seed, never equal to the current one. */
export function pickRandomSilkSeed(current: unknown, random: () => number = Math.random): number {
  const seed = 1 + Math.floor(random() * 9999);
  return seed === Number(current) ? (seed % 9999) + 1 : seed;
}

export function AppHome(): React.JSX.Element {
  return (
    <ToolcraftApp
      canvasContent={<DitherRenderer />}
      className="h-dvh min-h-dvh"
      onPanelAction={({ action, dispatch, reportProgress, state }) => {
        if (action.value === "export-png") {
          return exportDitherImage(state, reportProgress);
        }

        if (action.value === "silk-randomize") {
          dispatch({
            label: "Randomize silk",
            target: "silk.seed",
            type: "controls.setValue",
            value: pickRandomSilkSeed(state.values["silk.seed"]),
          });
        }

        return undefined;
      }}
      renderDefaultCanvasMedia={false}
      schema={appSchema}
    />
  );
}
