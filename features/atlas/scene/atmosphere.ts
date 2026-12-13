import * as T from "three";
import { mesh, randomFor } from "./primitives";
import { clouds } from "./clouds";
import { cloudFlowGLSL } from "./cloudField";
import { landscape } from "./landscape";

const waterVertex = `
  varying vec3 world;
  void main() {
    vec4 wt = modelMatrix * vec4(position,1.);
    world = wt.xyz;
    gl_Position = projectionMatrix * viewMatrix * wt;
  }
`;

const waterFragment = `
  varying vec3 world;
  uniform float time;
  uniform float daylight;
  uniform vec2 wind;
  ${cloudFlowGLSL}
  void main() {
    vec3 view=normalize(cameraPosition-world);
    vec2 ripples=world.xz-wind*time*.085;
    vec3 cloud = atlasWeather(world.xz * .048, .85);
    float mist = smoothstep(.20, .78, cloud.b);
    float waves=sin(ripples.y*14.+cloud.r*4.1-time*1.3)*.68
      +sin(ripples.y*27.+ripples.x*.84-time*2.2)*.32;
    float shore=exp(-abs(world.x+1.)*.15)*exp(-abs(world.z-8.)*.12);
    float glint=exp(-abs(world.x+.8)*.60)*exp(-abs(world.z-10.)*.23)*pow(max(waves*.5+.5,0.),3.8);
    float edge=exp(-distance(world.xz,vec2(0.,8.))*.19);
    vec3 color=mix(vec3(.015,.10,.105),vec3(.025,.24,.215),shore*.79);
    vec3 reflection = mix(vec3(.10,.24,.29), vec3(.51,.64,.65), daylight);
    color=mix(color,reflection,.23+.11*waves+.24*mist);
    color+=vec3(.72,.37,.10)*glint*.62;
    float alpha = edge * (.18 + .47 * view.y) * (1. - .57 * mist);
    gl_FragColor=sRGBTransferEOTF(vec4(color, alpha));
    #include <colorspace_fragment>
  }
`;

export function atmosphere(parent: T.Scene, compact: boolean, redraw: () => void) {
  const group = new T.Group();
  group.name = "Atlas atmosphere";
  parent.add(group);
  const daylight = { value: 0 };
  const waterTime = { value: 0 };
  const windDirection = { value: new T.Vector2(.64, -.28) };
  const cloudLayer = clouds(group, compact, redraw, windDirection);
  const water = mesh(group, new T.PlaneGeometry(60, 43), new T.ShaderMaterial({
    vertexShader: waterVertex, fragmentShader: waterFragment, transparent: true, depthWrite: false,
    uniforms: { ...cloudLayer.field.uniforms, time: waterTime, daylight, wind: windDirection },
  }), [0, -.76, 4]);
  water.rotation.x = -Math.PI / 2;
  water.renderOrder = -1;
  const horizon = landscape(group, compact, { time: waterTime, daylight, wind: windDirection }, cloudLayer.field.uniforms);

  // The established sky pattern is independent of the cloud bank count.
  const random = randomFor(compact ? 3270378621 : 2639693888);
  const stars: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i < 116; i++) {
    stars.push(-48 + random() * 95, 5 + random() * 37, -42 - random() * 40);
    const intensity = .29 + random() * .65;
    colors.push(.84 * intensity, 1 * intensity, .90 * intensity);
  }
  const skyPoints = new T.BufferGeometry();
  skyPoints.setAttribute("position", new T.Float32BufferAttribute(stars, 3));
  skyPoints.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const starField = new T.Points(skyPoints, new T.PointsMaterial({
    size: .061, transparent: true, vertexColors: true, opacity: .34, depthWrite: false, fog: false,
  }));
  starField.renderOrder = -3;
  group.add(starField);
  return {
    daylight,
    starField,
    windDirection,
    moveLandscape(time: number) { waterTime.value = time; },
    ...horizon,
    ...cloudLayer,
  };
}
