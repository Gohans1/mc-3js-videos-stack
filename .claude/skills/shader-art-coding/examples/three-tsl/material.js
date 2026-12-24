// Library noise inside a lit three.js material. `library.js` is made by:
//   shader snippet warpedFbm ridgedFbm fbm2d --tsl > library.js
import { color, float, mix, smoothstep, uniform, uv, vec3, wgslFn } from 'three/tsl';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import { library, fbm2d, ridgedFbm } from './library.js';

// `warpedFbm` also writes its two warp vectors, which a node cannot return: a function of your own packs them.
const marble = wgslFn(/* wgsl */ `
fn marble(p: vec2f, strength: f32) -> vec3f {
    var q: vec2f;
    var r: vec2f;
    let height = warpedFbm(p, strength, 5, &q, &r);
    return vec3f(height, length(q), r.y);
}`, [library]);

export function marbleMaterial() {
    const time = uniform(0), place = uv().mul(vec3(8, 4, 0).xy).add(time.mul(0.02));
    const field = marble({ p: place, strength: float(2.4) }).toVar();
    const vein = smoothstep(0.55, 0.9, ridgedFbm({ p_in: place.mul(0.8), octaves: 5 }));
    const material = new MeshPhysicalNodeMaterial({ clearcoat: 1, clearcoatRoughness: 0.06 });
    const stone = mix(color(0x16343a), color(0xd8d2c2), smoothstep(-0.5, 0.7, field.x));
    material.colorNode = mix(mix(stone, color(0x7a3b22), field.y.mul(0.6)), color(0xe9c98a), vein);
    material.roughnessNode = float(0.42).sub(vein.mul(0.2)).add(fbm2d({ p: place.mul(20), octaves: 3 }).mul(0.08));
    material.metalnessNode = vein;
    return { material, update: t => { time.value = t; } };
}
