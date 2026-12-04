// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { DRIVE_METHODS, driveBlocker, setDriveMethod, useDriveMethod, type DriveMethod } from "./controlMethods";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const robot = (over: Record<string, unknown> = {}) => ({
  leader_port: "COM3",
  leader_config: "leader",
  follower_port: "COM4",
  follower_config: "follower",
  is_clean: true,
  ...over,
});

describe("driveBlocker", () => {
  it("needs an arm", () => {
    expect(driveBlocker("keyboard", null)).toBe("Choose an arm first");
  });

  it("lets browser methods drive with only the follower set up", () => {
    const followerOnly = robot({ leader_port: "", leader_config: "", is_clean: false });
    for (const m of DRIVE_METHODS.filter((m) => !m.needsLeader)) {
      expect(driveBlocker(m.id, followerOnly)).toBeNull();
    }
    expect(driveBlocker("leader", followerOnly)).toBe("Set up both arms first");
  });

  it("always needs the follower", () => {
    expect(driveBlocker("gamepad", robot({ follower_config: "" }))).toBe("Set up the follower first");
  });
});

describe("useDriveMethod", () => {
  it("remembers the choice and tells every screen", () => {
    const seen: DriveMethod[][] = [[], []];
    const Probe = ({ i }: { i: number }) => {
      seen[i].push(useDriveMethod()[0]);
      return null;
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(React.createElement(React.Fragment, null, React.createElement(Probe, { i: 0 }), React.createElement(Probe, { i: 1 }))));
    act(() => setDriveMethod("script"));
    expect(seen[0].at(-1)).toBe("script");
    expect(seen[1].at(-1)).toBe("script");
    expect(localStorage.getItem("launchLab.driveMethod")).toBe("script");
    act(() => setDriveMethod("leader"));
    act(() => root.unmount());
  });
});
