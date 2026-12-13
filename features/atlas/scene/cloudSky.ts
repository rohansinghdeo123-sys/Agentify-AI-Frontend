import * as T from "three";
import { atlasCloudscapeDrift } from "../atmosphereClock";
import { cloudFlowGLSL, type createCloudField } from "./cloudField";

const skyVertex = `
  uniform mat4 inverseProjection;
  uniform mat4 cameraToWorld;
  varying vec2 skyUV;
  varying vec3 skyRay;
  void main() {
    skyUV = position.xy * .5 + .5;
    vec4 viewRay = inverseProjection * vec4(position.xy, 1., 1.);
    skyRay = mat3(cameraToWorld) * viewRay.xyz;
    gl_Position = vec4(position.xy, 1., 1.);
  }
`;

const skyFragment = `
  varying vec2 skyUV;
  varying vec3 skyRay;
  uniform sampler2D skyPhoto;
  uniform vec3 coverOffset;
  uniform vec2 viewportCrop;
  uniform float aspect;
  uniform vec2 cameraShift;
  uniform vec4 cloudGust;
  uniform vec3 light;
  uniform float emergence;
  uniform float daylight;
  ${cloudFlowGLSL}

  vec3 wash(vec3 color, vec4 tint) {
    return mix(color, tint.rgb, tint.a);
  }

  float gradientPosition(vec2 p, vec2 axis) {
    vec2 viewport = vec2(aspect, 1.);
    return clamp(.5 + dot((p - .5) * viewport, axis) / dot(abs(axis), viewport), 0., 1.);
  }

  void main() {
    vec2 p = (skyUV - .5 - coverOffset.xy) / coverOffset.z + .5;
    vec2 photoUV = (p - .5) * viewportCrop + vec2(.5, .5 + .04 * (1. - viewportCrop.y));
    vec3 skyPoint = cameraPosition + skyRay * (49. / max(.44, -skyRay.z));
    vec2 world = vec2(skyPoint.x, skyPoint.y + skyPoint.z * .46) * .037;
    vec3 field = atlasWeather(world, .66);
    vec2 cursor = (skyUV - cloudGust.xy) * vec2(1., .78);
    float influence = cloudGust.z * (1. - smoothstep(.01, .14, dot(cursor, cursor)));
    vec2 curl = vec2(-cursor.y, cursor.x) * influence;
    photoUV += emergence * viewportCrop * (cameraShift + (field.rg - .5) * .019 + curl * .068);
    // Mirrored overscan keeps the textured horizon continuous during orbits.
    photoUV = 1. - abs(1. - mod(photoUV, 2.));
    vec3 photo = texture2D(skyPhoto, photoUV).rgb;
    vec3 inputColor = sRGBTransferOETF(vec4(photo, 1.)).rgb;
    float dayGrade = gradientPosition(p, vec2(.375, -.927));
    vec4 day = mix(vec4(1., .949, .851, .102), vec4(.788, .878, .863, .074), min(dayGrade / .47, 1.));
    day = mix(day, vec4(.133, .29, .34, .216), max((dayGrade - .47) / .53, 0.));
    float nightGrade = gradientPosition(p, vec2(.156, -.988));
    vec4 night = mix(vec4(.024, .094, .145, .741), vec4(.047, .161, .231, .471), min(nightGrade / .31, 1.));
    night = mix(night, vec4(.086, .251, .278, .302), clamp((nightGrade - .31) / .20, 0., 1.));
    night = mix(night, vec4(.039, .204, .235, .396), clamp((nightGrade - .51) / .21, 0., 1.));
    night = mix(night, vec4(.020, .114, .172, .749), max((nightGrade - .72) / .28, 0.));
    vec3 color = wash(inputColor, mix(night, day, daylight));
    vec2 pool = (skyUV - vec2(.34, 1.04)) * vec2(1.45, .9);
    float rim = (1. - smoothstep(.02, .65, dot(pool, pool))) * (.09 + daylight * .03);
    float shaft = 1. - smoothstep(.015, .24, abs(dot(skyUV - vec2(.39, .58), vec2(.82, -.55))));
    float scatter = (.55 + field.b * .45) * (.60 + light.x * .40);
    color = wash(color, vec4(mix(vec3(.70,.88,.88), vec3(1.,.97,.87), daylight), rim + shaft * .045 * scatter));
    color += emergence * (field.b - .5) * .033;
    gl_FragColor = sRGBTransferEOTF(vec4(color, 1.));
    #include <colorspace_fragment>
  }
`;

export function createCloudSky(photo: T.Texture, field: ReturnType<typeof createCloudField>, compact: boolean) {
  const uniforms = {
    ...field.uniforms,
    skyPhoto: { value: photo },
    inverseProjection: { value: new T.Matrix4() },
    cameraToWorld: { value: new T.Matrix4() },
    coverOffset: { value: new T.Vector3() },
    viewportCrop: { value: new T.Vector2() },
    aspect: { value: 1 },
    cameraShift: { value: new T.Vector2() },
    light: { value: new T.Vector3(1, 0, 0) },
    emergence: { value: 0 },
    daylight: { value: 0 },
  };
  const material = new T.ShaderMaterial({
    defines: compact ? {} : { CLOUD_DETAIL: 1 }, uniforms,
    vertexShader: skyVertex, fragmentShader: skyFragment,
    depthWrite: false, toneMapped: false,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  mesh.name = "World-space photograph and atmospheric scattering";
  // Draw at the far depth after opaque geometry so hidden pixels can be rejected.
  mesh.renderOrder = 100;
  mesh.frustumCulled = false;
  mesh.visible = false;
  const direction = new T.Vector3();
  const reference = new T.Vector3();
  return {
    mesh,
    daylight: uniforms.daylight,
    update(camera: T.PerspectiveCamera, eye: T.Vector3, target: T.Vector3, time: number, emergence: number, reduced: boolean) {
      const drift = reduced ? { x: 0, y: 0, scale: 1 } : atlasCloudscapeDrift(time);
      uniforms.coverOffset.value.set(drift.x, -drift.y, 1.04 * drift.scale);
      uniforms.inverseProjection.value = camera.projectionMatrixInverse;
      uniforms.cameraToWorld.value = camera.matrixWorld;
      const image = photo.image as HTMLImageElement | null;
      const ratio = image ? image.naturalWidth / image.naturalHeight : 1672 / 941;
      uniforms.viewportCrop.value.set(Math.min(1, camera.aspect / ratio), Math.min(1, ratio / camera.aspect));
      uniforms.aspect.value = camera.aspect;
      camera.getWorldDirection(direction);
      reference.subVectors(target, eye).normalize();
      uniforms.cameraShift.value.set(
        (direction.x - reference.x) * .12 + (camera.position.x - eye.x) * .0014,
        (direction.y - reference.y) * .14 + (camera.position.y - eye.y) * .0017,
      );
      uniforms.emergence.value = emergence;
      uniforms.light.value.x = .86 + .14 * Math.cos(time * .17);
    },
  };
}
