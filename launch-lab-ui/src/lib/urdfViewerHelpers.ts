import {
  LoadingManager,
  Object3D,
  PerspectiveCamera,
  Vector3,
  Color,
  AmbientLight,
  DirectionalLight,
  GridHelper,
  Scene,
  Mesh,
  MeshStandardMaterial,
  LineBasicMaterial,
} from "three";
import { toast } from "@/components/ui/sonner";
import { loadMeshFile } from "./meshLoaders";

// Define the interface for the URDF viewer element
export interface URDFViewerElement extends HTMLElement {
  setJointValue: (joint: string, value: number) => void;
  loadMeshFunc?: (
    path: string,
    manager: LoadingManager,
    done: (result: Object3D | null, err?: Error) => void
  ) => void;

  // Extended properties for camera fitting
  camera: PerspectiveCamera;
  controls: {
    target: Vector3;
    update: () => void;
  };
  robot: Object3D;
  redraw: () => void;
  up: string;
  scene: Scene;
}

/** Object3D.name of the ground grid added in createUrdfViewer, for lookup by fitGridToRobot. */
export const FLOOR_GRID_NAME = "launch-lab-floor-grid";

/**
 * Creates and configures a URDF viewer element
 */
export function createUrdfViewer(
  container: HTMLDivElement,
  isDarkMode: boolean
): URDFViewerElement {
  // Clear any existing content
  container.innerHTML = "";

  // Create the urdf-viewer element
  const viewer = document.createElement("urdf-viewer") as URDFViewerElement;
  viewer.classList.add("w-full", "h-full");

  // Add the element to the container
  container.appendChild(viewer);

  // Set initial viewer properties
  viewer.setAttribute("up", "Z");
  // The stage is transparent: the panel behind it (glass, wallpaper) is the backdrop.
  setViewerColor(viewer, "transparent");
  viewer.setAttribute("highlight-color", BRAND.orange);
  viewer.setAttribute("auto-redraw", "true");
  // viewer.setAttribute("display-shadow", ""); // Enable shadows

  // Add ambient light to the scene
  // Studio light: soft fill, a warm key from above, a cool sky rim from behind so
  // the orange shell and navy servos separate from a dark stage.
  const ambientLight = new AmbientLight(0xffffff, 0.55);
  viewer.scene.add(ambientLight);

  const directionalLight = new DirectionalLight(0xfff1e4, 0.9);
  directionalLight.position.set(5, 30, 5);
  directionalLight.castShadow = true;
  viewer.scene.add(directionalLight);

  const rimLight = new DirectionalLight(BRAND.sky, 0.7);
  rimLight.position.set(-6, 8, -10);
  viewer.scene.add(rimLight);

  // Ground grid, for a sense of scale and distance while teleoperating.
  // Added directly to `scene` (not `world`), which stays in three.js's
  // native Y-up frame regardless of the URDF's own up axis — `_setUp` on the
  // viewer element compensates for that by rotating `world` instead, so a
  // GridHelper here (built flat in the XZ plane) needs no rotation of its
  // own to lie under the robot. Sized to a 1x1 unit placeholder at creation;
  // `fitGridToRobot` rescales and repositions it once a model's bounding box
  // is known, since that can be any real-world unit depending on the URDF.
  // Blueprint floor in brand sky blue; opacity follows the theme (setGridTheme).
  const grid = new GridHelper(1, 16, BRAND.sky, BRAND.sky);
  grid.name = FLOOR_GRID_NAME;
  const gridMaterial = grid.material as LineBasicMaterial;
  gridMaterial.transparent = true;
  gridMaterial.depthWrite = false;
  viewer.scene.add(grid);
  setGridTheme(viewer, isDarkMode);

  // Camera position is no longer adjusted automatically to prevent auto-zooming.
  // The user can control the view with the mouse.

  return viewer;
}

/**
 * Rescale and reposition the ground grid to sit under a newly-loaded robot.
 *
 * The grid is built at a fixed 1x1 size since createUrdfViewer runs before
 * any model exists, so it has no sense of the URDF's unit scale — this call
 * (made once the robot's bounding box is known, alongside the existing
 * camera auto-fit) is what actually sizes it. `center`/`minY`/`maxDim` are
 * passed in rather than recomputed so callers that already have a bounding
 * box (fitRobotToView) don't compute it twice.
 */
export function fitGridToRobot(
  viewer: URDFViewerElement,
  center: Vector3,
  minY: number,
  maxDim: number
): void {
  const grid = viewer.scene.getObjectByName(FLOOR_GRID_NAME);
  if (!grid) return;

  // Framed a few grid-widths wider than the robot so it reads as a floor
  // rather than a tight box drawn around the model.
  const size = Math.max(maxDim * 4, 0.01);
  grid.scale.setScalar(size);
  // A hair below the robot's lowest point avoids z-fighting with anything
  // (a gripper, a mounting plate) that sits flush with its own base.
  grid.position.set(center.x, minY - size * 0.001, center.z);
}

/**
 * Setup mesh loading function for URDF viewer
 */
export function setupMeshLoader(
  viewer: URDFViewerElement,
  urlModifierFunc: ((url: string) => string) | null
): void {
  if ("loadMeshFunc" in viewer) {
    viewer.loadMeshFunc = (
      path: string,
      manager: LoadingManager,
      done: (result: Object3D | null, err?: Error) => void
    ) => {
      // Apply URL modifier if available (for custom uploads)
      const modifiedPath = urlModifierFunc ? urlModifierFunc(path) : path;

      // If loading fails, log the error but continue
      try {
        loadMeshFile(modifiedPath, manager, (result, err) => {
          if (err) {
            console.warn(`Error loading mesh ${modifiedPath}:`, err);
            // Try to continue with other meshes
            done(null);
          } else {
            done(result);
          }
        });
      } catch (err) {
        console.error(`Exception loading mesh ${modifiedPath}:`, err);
        done(null, err as Error);
      }
    };
  }
}

/**
 * Setup event handlers for joint highlighting
 */
export function setupJointHighlighting(
  viewer: URDFViewerElement,
  setHighlightedJoint: (joint: string | null) => void
): () => void {
  const onJointMouseover = (e: Event) => {
    const customEvent = e as CustomEvent;
    setHighlightedJoint(customEvent.detail);
  };

  const onJointMouseout = () => {
    setHighlightedJoint(null);
  };

  // Add event listeners
  viewer.addEventListener("joint-mouseover", onJointMouseover);
  viewer.addEventListener("joint-mouseout", onJointMouseout);

  // Return cleanup function
  return () => {
    viewer.removeEventListener("joint-mouseover", onJointMouseover);
    viewer.removeEventListener("joint-mouseout", onJointMouseout);
  };
}

/**
 * Setup model loading and error handling
 */
export function setupModelLoading(
  viewer: URDFViewerElement,
  urdfPath: string,
  packagePath: string,
  setCustomUrdfPath: (path: string) => void,
  alternativeRobotModels: string[] = [] // Add parameter for alternative models
): () => void {
  // Add XML content type hint for blob URLs
  const loadPath =
    urdfPath.startsWith("blob:") && !urdfPath.includes("#.")
      ? urdfPath + "#.urdf" // Add extension hint if it's a blob URL
      : urdfPath;

  // Set the URDF path
  viewer.setAttribute("urdf", loadPath);
  viewer.setAttribute("package", packagePath);

  // Handle error loading
  const onLoadError = () => {
    // toast.error("Failed to load model", {
    //   description: "There was an error loading the URDF model.",
    //   duration: 3000,
    // });

    // Use the provided alternativeRobotModels instead of the global window object
    if (alternativeRobotModels.length > 0) {
      const nextModel = alternativeRobotModels[0];
      if (nextModel) {
        setCustomUrdfPath(nextModel);
        toast.info("Trying alternative model...", {
          description: `First model failed to load. Trying ${
            nextModel.split("/").pop() || "alternative model"
          }`,
          duration: 2000,
        });
      }
    }
  };

  viewer.addEventListener("error", onLoadError);
  // The 'urdf-processed' event that handled auto-zooming has been removed.

  // Return cleanup function
  return () => {
    viewer.removeEventListener("error", onLoadError);
  };
}

/**
 * Sets the background color of the URDF viewer
 */
export function setViewerColor(viewer: URDFViewerElement, color: string): void {
  // Set the ambient color for the scene
  // viewer.setAttribute("ambient-color", color);

  // Set the background color on the viewer's parent container
  const container = viewer.parentElement;
  if (container) {
    container.style.backgroundColor = color;
  }
}

/**
 * Updates the viewer's colors based on the current theme
 */
export function updateViewerTheme(
  viewer: URDFViewerElement,
  isDarkMode: boolean
): void {
  setViewerColor(viewer, "transparent");
  viewer.setAttribute("highlight-color", BRAND.orange);
  setGridTheme(viewer, isDarkMode);

  // // Update the ambient light intensity based on theme
  // viewer.scene.traverse((object) => {
  //   if (object instanceof AmbientLight) {
  //     object.intensity = isDarkMode ? 0.4 : 0.6; // Brighter in light mode
  //   }
  // });
}

// ── Launch Lab brand stage ────────────────────────────────────────────────

export const BRAND = {
  orange: "#EF8633",
  navy: "#16294A",
  sky: "#6EAADC",
} as const;

/** URDF joint names as people say them, in base-to-tip order. */
export const JOINT_LABELS: Record<string, string> = {
  Rotation: "Shoulder pan",
  Pitch: "Shoulder lift",
  Elbow: "Elbow",
  Wrist_Pitch: "Wrist flex",
  Wrist_Roll: "Wrist roll",
  Jaw: "Gripper",
};

/** Which URDF link carries each LeRobot motor (the motor's own housing). */
export const MOTOR_LINKS: Record<string, string> = {
  shoulder_pan: "base",
  shoulder_lift: "shoulder",
  elbow_flex: "upper_arm",
  wrist_flex: "lower_arm",
  wrist_roll: "wrist",
  gripper: "gripper",
};

export function setGridTheme(viewer: URDFViewerElement, isDarkMode: boolean): void {
  const grid = viewer.scene.getObjectByName(FLOOR_GRID_NAME) as GridHelper | undefined;
  if (!grid) return;
  (grid.material as LineBasicMaterial).opacity = isDarkMode ? 0.22 : 0.4;
  viewer.redraw();
}

/**
 * Repaint the SO-101 in brand materials: printed parts orange, servos navy.
 * Each mesh gets its own material so one motor can be highlighted alone.
 */
export function paintBrandMaterials(viewer: URDFViewerElement): void {
  if (!viewer.robot) return;
  viewer.robot.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    const current = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const color = (current as { color?: Color } | undefined)?.color;
    // URDF materials: "3d_printed" is yellow, "sts3215" near-black.
    const isMotor = !color || color.r + color.g + color.b < 1.2;
    mesh.userData.part = isMotor ? "motor" : "printed";
    mesh.material = new MeshStandardMaterial(
      isMotor
        ? { color: BRAND.navy, roughness: 0.38, metalness: 0.35 }
        : { color: BRAND.orange, roughness: 0.55, metalness: 0.04 }
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  viewer.redraw();
}

/** Motor meshes that belong to one link (not to the links further down the arm). */
export function motorMeshesFor(viewer: URDFViewerElement, motor: string): Mesh[] {
  const linkName = MOTOR_LINKS[motor];
  const robot = viewer.robot as Object3D & { links?: Record<string, Object3D> };
  const link = linkName ? robot?.links?.[linkName] : undefined;
  if (!link) return [];
  const meshes: Mesh[] = [];
  for (const child of link.children) {
    if (!(child as { isURDFVisual?: boolean }).isURDFVisual) continue;
    child.traverse((obj) => {
      const mesh = obj as Mesh;
      if (mesh.isMesh && mesh.userData.part === "motor") meshes.push(mesh);
    });
  }
  return meshes;
}

/** "current" is the motor the user should have plugged in right now. */
export type MotorFocusState = "pending" | "current" | "done" | "error";

/**
 * X-ray mode for motor setup: printed parts turn to a faint shell so the servos read
 * clearly. The motor to plug in now glows orange, finished ones turn sky blue, a
 * failed one red. Pass null to restore the normal brand materials.
 */
export function applyMotorFocus(
  viewer: URDFViewerElement,
  focus: Record<string, MotorFocusState> | null
): void {
  if (!viewer.robot) return;
  const motorOf = new Map<Mesh, string>();
  if (focus) {
    for (const motor of Object.keys(MOTOR_LINKS)) {
      for (const mesh of motorMeshesFor(viewer, motor)) motorOf.set(mesh, motor);
    }
  }
  viewer.robot.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.userData.part) return;
    const base = mesh.material as MeshStandardMaterial;
    if (!mesh.userData.brandMaterial) mesh.userData.brandMaterial = base;
    const brand = mesh.userData.brandMaterial as MeshStandardMaterial;
    if (!focus) {
      mesh.material = brand;
      return;
    }
    if (mesh.userData.part === "printed") {
      mesh.material = new MeshStandardMaterial({
        color: BRAND.sky,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        roughness: 1,
      });
      return;
    }
    const state = focus[motorOf.get(mesh) ?? ""] ?? "pending";
    const tint = {
      current: BRAND.orange,
      done: BRAND.sky,
      error: "#E5484D",
      pending: BRAND.navy,
    }[state];
    mesh.material = new MeshStandardMaterial({
      color: tint,
      emissive: state === "pending" ? "#000000" : tint,
      emissiveIntensity: state === "current" ? 0.55 : state === "pending" ? 0 : 0.25,
      roughness: 0.4,
      metalness: 0.2,
    });
  });
  viewer.redraw();
}
