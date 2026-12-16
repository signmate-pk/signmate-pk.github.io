/**
 * The 3D avatar (Three.js): a simple head and torso, arms from the recorded pose, and two fully
 * articulated hands (21 joints, bones and a palm each). Left hand teal, right hand amber, matching the
 * camera overlay. Hands are drawn with instanced meshes, so a frame costs a handful of draw calls.
 */
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { HAND_CONNECTIONS } from "../tracking/landmarks";
import { HAND_COLORS } from "../tracking/overlay";
import { elbowPosition, restingArm } from "./arm";
import { SLOT } from "./motion";
import type { AvatarPose } from "./timeline";

// Hands are the message: drawn thick enough to read from across a room (positions stay true to life).
const JOINT_RADIUS = 0.043;
const TIP_RADIUS = 0.05;
const BONE_RADIUS = 0.036;
const UPPER_ARM_RADIUS = 0.1;
const FOREARM_RADIUS = 0.08;
// Arms are clearly lighter than the torso so a forearm crossing the chest stays visible.
const BODY_COLOR = "#2c3542";
const ARM_COLOR = "#7a8ba0";
const SKIN_COLOR = "#56667a";
const FINGERTIPS = new Set([4, 8, 12, 16, 20]);
/** Depth of the head and torso centres (hands and arms are around z = 0, in front). */
const HEAD_DEPTH = -0.42;
const TORSO_DEPTH = -0.4;
/** Palm as a fan of triangles around the wrist. */
const PALM = [0, 1, 5, 9, 13, 17];

/** Where the body sits when the recording has no pose (shoulder width = 1, chest at the origin). */
const DEFAULT_BODY = {
  leftShoulder: new Vector3(0.5, 0, 0),
  rightShoulder: new Vector3(-0.5, 0, 0),
  nose: new Vector3(0, 0.95, 0),
};

interface HandMeshes {
  joints: InstancedMesh;
  bones: InstancedMesh;
  palm: Mesh;
  palmPositions: Float32Array;
  material: MeshStandardMaterial;
}

const UP = new Vector3(0, 1, 0);

export class AvatarRenderer {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(28, 1, 0.1, 50);
  private readonly hands: { left: HandMeshes; right: HandMeshes };
  private readonly head: Mesh;
  private readonly eyes: Mesh[];
  private readonly torso: Mesh;
  private readonly neck: Mesh;
  private readonly shoulders: Mesh[];
  private readonly upperArms: Mesh[];
  private readonly forearms: Mesh[];
  private readonly elbows: Mesh[];
  private readonly disposables: { dispose(): void }[] = [];
  // Scratch objects (no allocation per frame).
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly mid = new Vector3();
  private readonly dir = new Vector3();
  private readonly scale = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly matrix = new Matrix4();
  private readonly leftShoulder = new Vector3();
  private readonly rightShoulder = new Vector3();
  private readonly elbow = new Vector3();
  private readonly wrist = new Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);

    this.camera.position.set(0, -0.2, 8.2);
    this.camera.lookAt(0, -0.25, 0);

    this.scene.add(new HemisphereLight(0xe6eef7, 0x0b0f14, 1.2));
    this.scene.add(new AmbientLight(0xffffff, 0.15));
    const key = new DirectionalLight(0xffffff, 1.7);
    key.position.set(2.5, 3, 6);
    this.scene.add(key);
    const rim = new DirectionalLight(0x9fd8ff, 0.6);
    rim.position.set(-4, 2, -3);
    this.scene.add(rim);

    const bodyMaterial = this.own(new MeshStandardMaterial({ color: BODY_COLOR, roughness: 0.65, metalness: 0.05 }));
    const skinMaterial = this.own(new MeshStandardMaterial({ color: SKIN_COLOR, roughness: 0.55, metalness: 0.02 }));
    const armMaterial = this.own(new MeshStandardMaterial({ color: ARM_COLOR, roughness: 0.55, metalness: 0.02 }));
    const eyeMaterial = this.own(new MeshStandardMaterial({ color: "#e8eef4", roughness: 0.3, emissive: new Color("#1a2430") }));
    const sphere = this.own(new SphereGeometry(1, 24, 16));
    const cylinder = this.own(new CylinderGeometry(1, 1, 1, 14));
    const capsule = this.own(new CapsuleGeometry(0.42, 1.0, 8, 20));

    this.head = this.add(new Mesh(sphere, skinMaterial));
    this.head.scale.set(0.34, 0.4, 0.34);
    this.eyes = [0, 1].map(() => {
      const eye = this.add(new Mesh(sphere, eyeMaterial));
      eye.scale.setScalar(0.045);
      return eye;
    });
    this.neck = this.add(new Mesh(cylinder, skinMaterial));
    this.torso = this.add(new Mesh(capsule, bodyMaterial));
    this.torso.scale.set(1.25, 1, 0.55);
    this.shoulders = [0, 1].map(() => {
      const joint = this.add(new Mesh(sphere, bodyMaterial));
      joint.scale.setScalar(0.13);
      return joint;
    });
    this.upperArms = [0, 1].map(() => this.add(new Mesh(cylinder, armMaterial)));
    this.forearms = [0, 1].map(() => this.add(new Mesh(cylinder, armMaterial)));
    this.elbows = [0, 1].map(() => {
      const joint = this.add(new Mesh(sphere, armMaterial));
      joint.scale.setScalar(0.095);
      return joint;
    });

    this.hands = {
      left: this.makeHand(HAND_COLORS.left, sphere, cylinder),
      right: this.makeHand(HAND_COLORS.right, sphere, cylinder),
    };
  }

  private own<T extends { dispose(): void }>(resource: T): T {
    this.disposables.push(resource);
    return resource;
  }

  private add<T extends Mesh>(mesh: T): T {
    this.scene.add(mesh);
    return mesh;
  }

  private makeHand(color: string, sphere: SphereGeometry, cylinder: CylinderGeometry): HandMeshes {
    const material = this.own(new MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.05 }));
    const palmMaterial = this.own(new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, side: DoubleSide, transparent: true, opacity: 0.85 }));
    const joints = new InstancedMesh(sphere, material, 21);
    const bones = new InstancedMesh(cylinder, material, HAND_CONNECTIONS.length);
    const palmPositions = new Float32Array((PALM.length - 2) * 3 * 3);
    const palmGeometry = this.own(new BufferGeometry());
    palmGeometry.setAttribute("position", new BufferAttribute(palmPositions, 3));
    const palm = new Mesh(palmGeometry, palmMaterial);
    for (const mesh of [joints, bones, palm]) {
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    this.disposables.push(joints, bones);
    return { joints, bones, palm, palmPositions, material };
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Places a cylinder mesh between two points. */
  private placeLimb(mesh: Mesh, from: Vector3, to: Vector3, radius: number): void {
    this.dir.subVectors(to, from);
    const length = this.dir.length();
    if (length < 1e-6) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.addVectors(from, to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, this.dir.divideScalar(length));
    mesh.scale.set(radius, length, radius);
  }

  private point(source: Float32Array, index: number, out: Vector3): Vector3 {
    return out.set(source[index * 3], source[index * 3 + 1], source[index * 3 + 2]);
  }

  private updateHand(meshes: HandMeshes, points: Float32Array, visible: number): void {
    const show = visible > 0.02;
    meshes.joints.visible = show;
    meshes.bones.visible = show;
    meshes.palm.visible = show;
    if (!show) return;
    for (let j = 0; j < 21; j += 1) {
      this.point(points, j, this.a);
      this.scale.setScalar((FINGERTIPS.has(j) ? TIP_RADIUS : JOINT_RADIUS) * visible);
      this.matrix.compose(this.a, this.quaternion.identity(), this.scale);
      meshes.joints.setMatrixAt(j, this.matrix);
    }
    HAND_CONNECTIONS.forEach(([from, to], k) => {
      this.point(points, from, this.a);
      this.point(points, to, this.b);
      this.dir.subVectors(this.b, this.a);
      const length = Math.max(1e-6, this.dir.length());
      this.mid.addVectors(this.a, this.b).multiplyScalar(0.5);
      this.quaternion.setFromUnitVectors(UP, this.dir.divideScalar(length));
      this.scale.set(BONE_RADIUS * visible, length, BONE_RADIUS * visible);
      this.matrix.compose(this.mid, this.quaternion, this.scale);
      meshes.bones.setMatrixAt(k, this.matrix);
    });
    meshes.joints.instanceMatrix.needsUpdate = true;
    meshes.bones.instanceMatrix.needsUpdate = true;

    const p = meshes.palmPositions;
    for (let k = 1; k < PALM.length - 1; k += 1) {
      const base = (k - 1) * 9;
      for (const [offset, joint] of [[0, PALM[0]], [3, PALM[k]], [6, PALM[k + 1]]] as const) {
        p[base + offset] = points[joint * 3];
        p[base + offset + 1] = points[joint * 3 + 1];
        p[base + offset + 2] = points[joint * 3 + 2];
      }
    }
    const geometry = meshes.palm.geometry;
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    (meshes.palm.material as Material).opacity = 0.85 * visible;
  }

  update(pose: AvatarPose): void {
    const p = pose.pose;
    const hasPose = pose.poseVisible > 0.02;
    const shoulderL = hasPose ? this.point(p, SLOT.LEFT_SHOULDER, this.leftShoulder) : this.leftShoulder.copy(DEFAULT_BODY.leftShoulder);
    const shoulderR = hasPose ? this.point(p, SLOT.RIGHT_SHOULDER, this.rightShoulder) : this.rightShoulder.copy(DEFAULT_BODY.rightShoulder);

    // Head, eyes and neck.
    // The signing space is in front of the body: head and torso sit slightly back, so hands at the
    // chin or crossing the chest are never hidden inside them.
    const nose = hasPose ? this.point(p, SLOT.NOSE, this.a) : this.a.copy(DEFAULT_BODY.nose);
    this.head.position.set(nose.x, nose.y + 0.12, HEAD_DEPTH);
    const eyeSlots = [SLOT.LEFT_EYE, SLOT.RIGHT_EYE];
    this.eyes.forEach((eye, i) => {
      if (hasPose) {
        this.point(p, eyeSlots[i], this.b);
        eye.position.set(this.b.x, this.b.y, HEAD_DEPTH + 0.31);
      } else {
        eye.position.set(nose.x + (i === 0 ? 0.12 : -0.12), nose.y + 0.16, HEAD_DEPTH + 0.31);
      }
    });
    this.mid.addVectors(shoulderL, shoulderR).multiplyScalar(0.5);
    this.b.set(this.mid.x, this.mid.y + 0.05, TORSO_DEPTH + 0.05);
    this.placeLimb(this.neck, this.b, this.head.position, 0.11);

    // Torso hangs from the shoulder line.
    const width = shoulderL.distanceTo(shoulderR);
    this.torso.position.set(this.mid.x, this.mid.y - 0.82, TORSO_DEPTH);
    this.torso.rotation.z = Math.atan2(shoulderL.y - shoulderR.y, shoulderL.x - shoulderR.x);
    this.torso.scale.set(1.22 * width, 1, 0.55 * width);

    // Shoulders and arms: shoulder → elbow → the hand's wrist (or the pose wrist without a hand).
    const sides = [
      { shoulder: shoulderL, elbowSlot: SLOT.LEFT_ELBOW, wristSlot: SLOT.LEFT_WRIST, hand: pose.left, handVisible: pose.leftVisible, outward: 1 as const },
      { shoulder: shoulderR, elbowSlot: SLOT.RIGHT_ELBOW, wristSlot: SLOT.RIGHT_WRIST, hand: pose.right, handVisible: pose.rightVisible, outward: -1 as const },
    ];
    sides.forEach((side, i) => {
      this.shoulders[i].position.copy(side.shoulder);
      if (!hasPose) {
        // No body in the recording (e.g. alphabet pictures): an arm of real proportions reaches the hand,
        // and an arm whose hand is not in the picture rests at the side.
        this.upperArms[i].visible = true;
        this.forearms[i].visible = true;
        this.elbows[i].visible = true;
        if (side.handVisible <= 0.02) {
          restingArm(side.shoulder, side.outward, this.elbow, this.wrist);
          this.elbows[i].position.copy(this.elbow);
          this.placeLimb(this.upperArms[i], side.shoulder, this.elbow, UPPER_ARM_RADIUS);
          this.placeLimb(this.forearms[i], this.elbow, this.wrist, FOREARM_RADIUS);
          return;
        }
        const wrist = this.point(side.hand, 0, this.wrist);
        const elbow = elbowPosition(side.shoulder, wrist, side.outward, this.elbow);
        this.elbows[i].position.copy(elbow);
        this.placeLimb(this.upperArms[i], side.shoulder, elbow, UPPER_ARM_RADIUS);
        this.placeLimb(this.forearms[i], elbow, wrist, FOREARM_RADIUS);
        return;
      }
      const elbow = this.point(p, side.elbowSlot, this.elbow);
      this.elbows[i].visible = true;
      this.elbows[i].position.copy(elbow);
      const wrist = side.handVisible > 0.02 ? this.point(side.hand, 0, this.wrist) : this.point(p, side.wristSlot, this.wrist);
      this.placeLimb(this.upperArms[i], side.shoulder, elbow, UPPER_ARM_RADIUS);
      this.placeLimb(this.forearms[i], elbow, wrist, FOREARM_RADIUS);
    });

    this.updateHand(this.hands.left, pose.left, pose.leftVisible);
    this.updateHand(this.hands.right, pose.right, pose.rightVisible);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const resource of this.disposables) resource.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
