import React, { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import * as THREE from "three";
import URDFManipulator from "urdf-loader/src/urdf-manipulator-element.js";
import { cn } from "@/lib/utils";
import { useUrdf } from "@/hooks/useUrdf";
import { useRealTimeJoints } from "@/hooks/useRealTimeJoints";
import { resolveTheme, useTheme } from "@/contexts/ThemeContext";
import {
  applyMotorFocus,
  createUrdfViewer,
  fitGridToRobot,
  JOINT_LABELS,
  MotorFocusState,
  paintBrandMaterials,
  setGridTheme,
  setupJointHighlighting,
  setupMeshLoader,
  setupModelLoading,
  URDFViewerElement,
} from "@/lib/urdfViewerHelpers";

if (typeof window !== "undefined" && !customElements.get("urdf-viewer")) {
  customElements.define("urdf-viewer", URDFManipulator);
}

const DEFAULT_URDF = "/so-101-urdf/urdf/so101_new_calib.urdf";
const JOINT_ORDER = ["Rotation", "Pitch", "Elbow", "Wrist_Pitch", "Wrist_Roll", "Jaw"];
// Shown until the real arm streams: raised, reaching down, as if waiting for a task.
// (All-zero joints lay the SO-101 out flat, which reads as broken.)
const READY_POSE: Record<string, number> = {
  Rotation: 0.35,
  Pitch: -0.55,
  Elbow: 0.55,
  Wrist_Pitch: 1.1,
  Wrist_Roll: 0,
  Jaw: 0.25,
};

export interface ArmTwinProps {
  className?: string;
  /** Follow the real arm over /ws/joint-data (teleoperation streams it). */
  live?: boolean;
  /** Motor setup X-ray: state per LeRobot motor name; null shows the normal arm. */
  motorFocus?: Record<string, MotorFocusState> | null;
  /** The small live/idle chip in the corner. */
  showStatus?: boolean;
  /** Six joint angles along the bottom edge while the arm streams. */
  showReadout?: boolean;
}

/** Map package:// mesh URLs in the bundled SO-101 URDF to the served mesh folder. */
const meshUrl = (url: string) => {
  if (url.includes("so_arm_description/meshes/")) {
    return url.replace(/.*so_arm_description\/meshes\//, "/so-101-urdf/meshes/");
  }
  if (url.endsWith(".stl") && !url.startsWith("/") && !url.startsWith("http")) {
    return `/so-101-urdf/meshes/${url}`;
  }
  return url;
};

/**
 * The SO-101 digital twin in Launch Lab colours. It mirrors the real arm the same way
 * leLab's viewer does (joint radians pushed over the joint-data socket) and can switch
 * to an X-ray view that points at one servo during motor ID setup.
 */
const UrdfViewer: React.FC<ArmTwinProps> = ({
  className,
  live = true,
  motorFocus = null,
  showStatus = true,
  showReadout = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<URDFViewerElement | null>(null);
  const motorFocusRef = useRef(motorFocus);
  motorFocusRef.current = motorFocus;
  const [loaded, setLoaded] = useState(false);
  const [highlightedJoint, setHighlightedJoint] = useState<string | null>(null);
  const { registerUrdfProcessor, alternativeUrdfModels, isDefaultModel } = useUrdf();
  const { theme } = useTheme();
  const isDark = resolveTheme(theme) === "dark";
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  const { isConnected, isStreaming, joints } = useRealTimeJoints({
    viewerRef,
    enabled: live && isDefaultModel,
  });

  // Custom URDF drop-in, kept from leLab's viewer (UrdfContext drives it).
  const [customUrdfPath, setCustomUrdfPath] = useState<string | null>(null);
  const [urlModifierFunc, setUrlModifierFunc] = useState<((url: string) => string) | null>(null);
  const packageRef = useRef<string>("");
  const urdfProcessor = useMemo(
    () => ({
      loadUrdf: (urdfPath: string) => setCustomUrdfPath(urdfPath),
      setUrlModifierFunc: (func: (url: string) => string) => setUrlModifierFunc(() => func),
      getPackage: () => packageRef.current,
    }),
    []
  );
  useEffect(() => {
    registerUrdfProcessor(urdfProcessor);
  }, [registerUrdfProcessor, urdfProcessor]);

  const fitToView = useCallback((viewer: URDFViewerElement) => {
    if (!viewer.robot) return;
    const box = new THREE.Box3().setFromObject(viewer.robot);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    fitGridToRobot(viewer, center, box.min.y, maxDim);
    // Three-quarter view from the front-right, a little above the shoulder.
    const offset = new THREE.Vector3(1, 0.55, 1.2).normalize().multiplyScalar(maxDim * 1.2);
    viewer.camera.position.copy(center).add(offset);
    viewer.controls.target.copy(center);
    viewer.controls.update();
    viewer.redraw();
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;
    setLoaded(false);
    const viewer = createUrdfViewer(containerRef.current, isDarkRef.current);
    viewerRef.current = viewer;
    setupMeshLoader(viewer, isDefaultModel ? meshUrl : urlModifierFunc);
    if (isDefaultModel) packageRef.current = "/";

    const urdfPath = isDefaultModel ? DEFAULT_URDF : customUrdfPath || "";
    const cleanupModel = urdfPath
      ? setupModelLoading(viewer, urdfPath, packageRef.current, setCustomUrdfPath, alternativeUrdfModels)
      : () => {};
    const cleanupHighlight = setupJointHighlighting(viewer, setHighlightedJoint);

    const onProcessed = () => {
      if (isDefaultModel) {
        for (const [joint, value] of Object.entries(READY_POSE)) viewer.setJointValue(joint, value);
      }
      paintBrandMaterials(viewer);
      if (motorFocusRef.current) applyMotorFocus(viewer, motorFocusRef.current);
      fitToView(viewer);
      setLoaded(true);
    };
    viewer.addEventListener("urdf-processed", onProcessed);

    const resize = new ResizeObserver(() => viewer.redraw());
    resize.observe(containerRef.current);

    return () => {
      resize.disconnect();
      cleanupHighlight();
      cleanupModel();
      viewer.removeEventListener("urdf-processed", onProcessed);
      viewerRef.current = null;
    };
  }, [isDefaultModel, customUrdfPath, urlModifierFunc, alternativeUrdfModels, fitToView]);

  useEffect(() => {
    if (viewerRef.current) setGridTheme(viewerRef.current, isDark);
  }, [isDark, loaded]);

  const focusKey = motorFocus ? JSON.stringify(motorFocus) : "";
  useEffect(() => {
    if (viewerRef.current && loaded) applyMotorFocus(viewerRef.current, motorFocusRef.current);
  }, [focusKey, loaded]);

  const status = !live ? null : isStreaming ? "live" : isConnected ? "idle" : "offline";

  return (
    <div className={cn("relative h-full w-full overflow-hidden", className)}>
      <div ref={containerRef} className="h-full w-full" />

      {!loaded && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-orange-500/25 border-t-orange-500" />
        </div>
      )}

      {showStatus && status && (
        <div className="glass-chip absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              status === "live" && "bg-orange-500 shadow-[0_0_0_4px_rgba(239,134,51,0.18)] animate-pulse",
              status === "idle" && "bg-sky-400",
              status === "offline" && "bg-gray-500"
            )}
          />
          <span className="text-gray-200">
            {status === "live" ? "Following the arm" : status === "idle" ? "Moves live while you drive" : "Not connected to Launch Lab"}
          </span>
        </div>
      )}

      {highlightedJoint && (
        <div className="glass-chip absolute left-3 top-12 z-10 rounded-full px-3 py-1.5 text-xs font-medium text-gray-100">
          {JOINT_LABELS[highlightedJoint] ?? highlightedJoint}
        </div>
      )}

      {showReadout && isStreaming && (
        <dl className="glass-chip absolute inset-x-3 bottom-3 z-10 grid grid-cols-3 gap-x-4 gap-y-1 rounded-2xl px-4 py-2.5 text-xs sm:grid-cols-6">
          {JOINT_ORDER.map((name) => (
            <div key={name} className="min-w-0">
              <dt className="truncate text-gray-400">{JOINT_LABELS[name]}</dt>
              <dd className="font-display text-sm tabular-nums text-white">
                {joints[name] === undefined ? "–" : `${((joints[name] * 180) / Math.PI).toFixed(0)}°`}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
};

export default memo(UrdfViewer);
