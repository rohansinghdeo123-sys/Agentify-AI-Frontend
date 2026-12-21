import * as T from "three";
import { atlasCloudscapeDrift } from "../atmosphereClock";
import { cloudFlowGLSL, cloudPanoramaGLSL, type createCloudField } from "./cloudField";
import { cloudScatterGLSL, type createCloudVolume } from "./cloudVolume";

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
  uniform bool hasPanorama;
  uniform vec3 coverOffset;
  uniform vec2 viewportCrop;
  uniform float aspect;
  uniform vec2 cameraShift;
  uniform vec4 cloudGust;
  uniform vec4 approach;
  uniform vec3 light;
  uniform float daylight;
  ${cloudFlowGLSL}
  ${cloudPanoramaGLSL}
  ${cloudScatterGLSL}

  vec3 wash(vec3 color, vec4 tint) {
    return mix(color, tint.rgb, tint.a);
  }

  float gradientPosition(vec2 p, vec2 axis) {
    vec2 viewport = vec2(aspect, 1.);
    return clamp(.5 + dot((p - .5) * viewport, axis) / dot(abs(axis), viewport), 0., 1.);
  }

  vec3 cloudHorizon(vec2 p, vec2 uv, vec3 noise, vec3 nearBank) {
    vec2 ray = p + cameraShift;
    vec2 distant = vec2((ray.x - .5) * aspect, ray.y);
    vec3 cirrus = atlasWeather(distant * vec2(.21, 1.25) + noise.xy * .024, .24);
    float high = smoothstep(.38, 1.14, ray.y);
    float wisps = smoothstep(.52, .85, cirrus.r + .09 * noise.g);
    vec3 blue = mix(vec3(.89,.94,.98), vec3(.22,.58,.82), high);
    vec3 twilight = mix(vec3(.19,.37,.54), vec3(.018,.061,.158), high);
    vec3 air = mix(twilight, blue, daylight) + wisps * mix(.037, .083, daylight);
    vec2 sun = (ray - vec2(.295, .72)) * vec2(min(aspect, 2.), 1.);
    float distance2 = dot(sun, sun);
    air += mix(vec3(.06,.11,.15), vec3(.26,.17,.066), daylight) * exp(-distance2 * 7.);
    float sides = smoothstep(.08, .53, abs(ray.x - .52));
    float rim = .59 + .235 * sides + .085 * (noise.r - .5) + .035 * (cirrus.g - .5);
    // Let side banks wrap around a tall screen instead of stretching the
    // bright centre of the panorama over both sides of the map.
    float tall = 1. - smoothstep(.6, 1.25, aspect);
    vec2 bankUV = vec2(uv.x, uv.y + .105 - .084 * sides);
    bankUV.x += tall * (ray.x - .5) * .46;
    bankUV.y = mix(bankUV.y, .55 + (ray.y - .5) * .95, tall);
    float tone = .31 + noise.r * .35 + cirrus.g * .29;
    if (hasPanorama) {
      vec3 bank = rollingFront(skyPhoto, bankUV, ray.y);
      tone = dot(sRGBTransferOETF(vec4(bank, 1.)).rgb, vec3(.23,.67,.10));
    }
    float edge = ray.y - rim - .20 * (tone - .6);
    float vapor = 1. - smoothstep(-.073, .041, edge);
    vec3 white = mix(vec3(.245,.41,.54), vec3(1.,.985,.918), smoothstep(.05,.99,tone));
    vec3 silver = mix(vec3(.043,.098,.172), vec3(.47,.65,.82), pow(tone, 2.2));
    vec3 cumulus = mix(silver, white, daylight);
    cumulus += vec3(.14,.11,.06) * exp(-abs(edge) * 37.) * (.4 + .6 * daylight);
    float low = smoothstep(.31, .59, ray.y);
    vec3 base = mix(nearBank * vec3(.86,.99,1.08), cumulus, .46 + .54 * low);
    float beam = exp(-abs(dot(ray - vec2(.31,.72), vec2(.87,.48))) * 6.);
    vec3 radiance = mix(vec3(.042,.087,.14),vec3(.15,.105,.056),daylight);
    return mix(air, base, vapor) + radiance * beam * (.55 + cirrus.g * .6);
  }

  void main() {
    vec4 column = cloudColumn();
    vec2 p = (skyUV - .5 - coverOffset.xy) / coverOffset.z + .5;
    vec2 photoUV = (p - .5) * viewportCrop + vec2(.5, .5 + .04 * (1. - viewportCrop.y));
    vec3 skyPoint = cameraPosition + skyRay * (49. / max(.44, -skyRay.z));
    vec2 world = vec2(skyPoint.x, skyPoint.y + skyPoint.z * .46) * .037;
    vec3 field = atlasWeather(world, .66);
    vec2 cursor = (skyUV - cloudGust.xy) * vec2(1., .78);
    float influence = cloudGust.z * (1. - smoothstep(.01, .14, dot(cursor, cursor)));
    vec2 curl = vec2(-cursor.y, cursor.x) * influence;
    photoUV += viewportCrop * (cameraShift + (field.rg - .5) * .012 + curl * .056);
    // Mirrored overscan keeps the textured horizon continuous during orbits.
    photoUV = 1. - abs(1. - mod(photoUV, 2.));
    // The volume is live even while the panorama is decoding or unavailable.
    vec3 inputColor = vec3(.46,.58,.68) + .28 * field.g;
    // The underside of the panorama is mostly shadow. Carry the sunlit
    // cumulus from above the horizon down into the volume beneath Atlas.
    // Sample with the same parallax and wind, without adding a screen layer.
    float deck = (1. - smoothstep(.28, .76, skyUV.y)) * (1. - approach.w);
    if (hasPanorama) {
      vec3 source = texture2D(skyPhoto, photoUV).rgb;
      if (approach.w < 1.) {
        vec2 detailUV = vec2(.5, .36) + vec2(.5 - photoUV.x, photoUV.y) * vec2(.92, .87);
        detailUV += vec2(-.27, .19) * (1. - viewportCrop.x);
        detailUV = 1. - abs(1. - mod(detailUV, 2.));
        vec3 detail = texture2D(skyPhoto, detailUV).rgb;
        float tone = sqrt(dot(detail, vec3(.23,.67,.10)));
        column.r = mix(column.r, .3 * column.r + .70 * tone, deck);
        source = mix(source, detail, deck);
      }
      inputColor = sRGBTransferOETF(vec4(source, 1.)).rgb;
    }
    vec4 grade;
    if (daylight > .5) {
      float d = gradientPosition(p, vec2(.375, -.927));
      grade = mix(vec4(1., .949, .851, .102), vec4(.788, .878, .863, .074), min(d / .47, 1.));
      grade = mix(grade, vec4(.133, .29, .34, .216), max((d - .47) / .53, 0.));
    } else {
      float n = gradientPosition(p, vec2(.156, -.988));
      grade = mix(vec4(.024, .094, .145, .741), vec4(.047, .161, .231, .471), min(n / .31, 1.));
      grade = mix(grade, vec4(.086, .251, .278, .302), clamp((n - .31) / .20, 0., 1.));
      grade = mix(grade, vec4(.039, .204, .235, .396), clamp((n - .51) / .21, 0., 1.));
      grade = mix(grade, vec4(.020, .114, .172, .749), max((n - .72) / .28, 0.));
    }
    vec3 color = wash(inputColor, grade);
    vec2 pool = (skyUV - vec2(.34, 1.04)) * vec2(1.45, .9);
    float rim = (1. - smoothstep(.02, .65, dot(pool, pool))) * (.09 + daylight * .03);
    float shaft = 1. - smoothstep(.015, .24, abs(dot(skyUV - vec2(.39, .58), vec2(.82, -.55))));
    float scatter = (.55 + field.b * .45) * (.60 + light.x * .40);
    color = wash(color, vec4(mix(vec3(.70,.88,.88), vec3(1.,.97,.87), daylight), rim + shaft * .045 * scatter));
    color += (field.b - .5) * .033;
    color = cloudHorizon(skyUV, photoUV, field, color);
    gl_FragColor = sRGBTransferEOTF(vec4(color, 1.));
    gl_FragColor.rgb = scatterColumn(gl_FragColor.rgb, 120., column);
    if (approach.w > 0.) {
      // Light scattered through the thickest mist has less saturation than
      // the clear sky. Return to the exact map grade on emergence.
      vec3 rgb = gl_FragColor.rgb;
      float luma = dot(rgb, vec3(.2126, .7152, .0722));
      float scatter = (.37 + .22 * daylight) * approach.w;
      gl_FragColor.rgb = mix(rgb, luma * vec3(.87, .96, 1.06), scatter);
    }
    #include <colorspace_fragment>
  }
`;

export function createCloudSky(photo: T.Texture, field: ReturnType<typeof createCloudField>, compact: boolean,
  volume: ReturnType<typeof createCloudVolume>["uniforms"]) {
  const uniforms = {
    ...field.uniforms,
    ...volume,
    skyPhoto: { value: photo },
    hasPanorama: { value: false },
    inverseProjection: { value: new T.Matrix4() },
    cameraToWorld: { value: new T.Matrix4() },
    coverOffset: { value: new T.Vector3() },
    viewportCrop: { value: new T.Vector2() },
    aspect: { value: 1 },
    cameraShift: { value: new T.Vector2() },
    light: { value: new T.Vector3(1, 0, 0) },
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
  const direction = new T.Vector3();
  const reference = new T.Vector3();
  return {
    mesh,
    daylight: uniforms.daylight,
    update(camera: T.PerspectiveCamera, eye: T.Vector3, target: T.Vector3, time: number, reduced: boolean) {
      const drift = reduced ? { x: 0, y: 0, scale: 1 } : atlasCloudscapeDrift(time);
      uniforms.coverOffset.value.set(drift.x, -drift.y, 1.04 * drift.scale);
      uniforms.inverseProjection.value = camera.projectionMatrixInverse;
      uniforms.cameraToWorld.value = camera.matrixWorld;
      const image = photo.image as HTMLImageElement | null;
      uniforms.hasPanorama.value = !!image?.naturalHeight;
      const ratio = image?.naturalHeight ? image.naturalWidth / image.naturalHeight : 1672 / 941;
      uniforms.viewportCrop.value.set(Math.min(1, camera.aspect / ratio), Math.min(1, ratio / camera.aspect));
      uniforms.aspect.value = camera.aspect;
      camera.getWorldDirection(direction);
      reference.subVectors(target, eye).normalize();
      uniforms.cameraShift.value.set(
        (direction.x - reference.x) * .36 + (camera.position.x - eye.x) * .004,
        (direction.y - reference.y) * .52 + (camera.position.y - eye.y) * .005,
      );
      uniforms.light.value.x = .86 + .14 * Math.cos(time * .17);
    },
  };
}
