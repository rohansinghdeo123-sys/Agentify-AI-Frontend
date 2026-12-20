import * as T from "three";
import { mesh, randomFor } from "./primitives";
import { clouds } from "./clouds";
import { cloudFlowGLSL, cloudPanoramaGLSL } from "./cloudField";
import { landscape } from "./landscape";
import { cloudScatterGLSL } from "./cloudVolume";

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
  uniform float reveal;
  uniform float approach;
  uniform sampler2D reflectionMap;
  uniform vec2 wind;
  ${cloudFlowGLSL}
  ${cloudPanoramaGLSL}
  ${cloudScatterGLSL}
  void main() {
    vec3 view=normalize(cameraPosition-world);
    vec2 drift = world.xz - wind * time * .12;
    vec3 cloud = atlasWeather(world.xz * .023, .85);
    vec2 swell = texture2D(cloudFlow, drift * vec2(.069, .36) + cloud.rg * .22).rg - .5;
    vec2 chop = texture2D(cloudFlow, (drift + wind * time * .2) * vec2(.37, 1.32) + swell * .16).rg - .5;
    vec3 n = normalize(vec3(.12 * swell.x + .086 * chop.x, 1., .23 * swell.y + .17 * chop.y));
    vec3 ray = reflect(-view, n);
    vec2 uv = vec2(.5 + .53 * ray.x, .18 + .93 * ray.y);
    vec3 bank = rollingFront(reflectionMap, uv, uv.y);
    float shine = pow(max(0., dot(ray, normalize(vec3(-.34,.52,-.80)))), 120.);
    float fresnel = pow(1. - clamp(dot(view,n), 0., 1.), 3.);
    vec3 deep = mix(vec3(.018,.062,.116), vec3(.055,.224,.335), daylight);
    vec3 light = mix(vec3(.36,.61,.85),vec3(1.,.975,.94),daylight);
    vec3 color = deep + light * (sqrt(bank) * (.23 + .62 * fresnel) + shine * .60);
    float gutter = exp(-distance(world.xz, vec2(-.8,10.)) * .55);
    color += vec3(1.,.63,.23) * gutter * (.27 + .61 * abs(chop.x));
    float shore = smoothstep(.32 - approach * .115, .61 - approach * .19, view.y + (cloud.r-.5)*.064);
    // Keep the channel reflective as the camera banks, letting the banks
    // obscure the far edge instead of dragging the horizon across the sky.
    shore *= 1. - approach * smoothstep(.09, .68, abs(view.x));
    float edge = 1. - smoothstep(31. + approach * 19.,63.,length(world.xz));
    float shadow = smoothstep(.29, .67, cloud.r * .72 + cloud.b * .28);
    color *= 1. - .19 * shadow;
    // The opened book shades the water immediately below the page block.
    vec2 book = abs(world.xz - vec2(-.56,8.5)) - vec2(7.4,2.75);
    color *= 1. - .49 * (1. - smoothstep(-.7,1.7,max(book.x,book.y) + .21 * chop.x));
    color *= mix(vec3(1.), vec3(.68,.73,.81), approach);
    float alpha = reveal * edge * shore * mix(.90 - .24 * cloud.b, .98, approach);
    gl_FragColor=sRGBTransferEOTF(vec4(color, alpha));
    gl_FragColor.rgb = inCloud(gl_FragColor.rgb, 1. / gl_FragCoord.w);
    #include <colorspace_fragment>
  }
`;

export function atmosphere(parent: T.Scene, compact: boolean, software: boolean, redraw: () => void) {
  const group = new T.Group();
  group.name = "Atlas atmosphere";
  parent.add(group);
  const daylight = { value: 0 };
  const waterTime = { value: 0 };
  const windDirection = { value: new T.Vector2(.64, .28) };
  const cloudLayer = clouds(group, compact, software, redraw, windDirection);
  const reveal = { value: 1 };
  const approach = { value: 0 };
  const water = mesh(group, new T.PlaneGeometry(130, 130), new T.ShaderMaterial({
    vertexShader: waterVertex, fragmentShader: waterFragment, transparent: true, depthWrite: false,
    uniforms: { ...cloudLayer.field.uniforms, ...cloudLayer.volume.uniforms, time: waterTime, daylight, wind: windDirection,
      reveal, approach, reflectionMap: { value: cloudLayer.cloudMap } },
  }), [0, -1.45, 0]);
  water.rotation.x = -Math.PI / 2;
  water.renderOrder = -1;
  const horizon = landscape(group, compact, { time: waterTime, daylight, wind: windDirection }, cloudLayer.field.uniforms, cloudLayer.volume.uniforms);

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
    setWorldReveal(progress: number, flight: number) {
      horizon.setWorldReveal(progress);
      approach.value = flight;
      reveal.value = Math.max(progress, flight);
      water.visible = reveal.value > 0;
    },
  };
}
