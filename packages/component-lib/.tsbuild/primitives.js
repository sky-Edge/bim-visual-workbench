/**
 * 十二种基础体。每个都是纯函数：给参数，出 GeometryData。
 * 原点统一在底面中心，向 +Y 生长。
 */
import { SceneError } from '@bimvz/core-types';
import { GeoBuilder } from './builder.js';
function pos(name, v, allowZero = false) {
    if (!Number.isFinite(v))
        throw new SceneError('E_INVALID_ARGUMENT', `${name} must be finite`, { name, v });
    if (allowZero ? v < 0 : v <= 0) {
        throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v });
    }
    return v;
}
const seg = (n, fallback = 16) => {
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(3, Math.min(128, Math.round(n)));
};
export function makeBox(p) {
    return new GeoBuilder().box(pos('width', p.width), pos('height', p.height), pos('depth', p.depth)).build();
}
export function makeCylinder(p) {
    const r = pos('radius', p.radius);
    const rt = p.radiusTop === undefined ? r : pos('radiusTop', p.radiusTop, true);
    return new GeoBuilder().cylinder(r, pos('height', p.height), seg(p.segments ?? 16), 0, 0, 0, rt).build();
}
export function makeCone(p) {
    return new GeoBuilder().cone(pos('radius', p.radius), pos('height', p.height), seg(p.segments ?? 16)).build();
}
export function makeSphere(p) {
    return new GeoBuilder().sphere(pos('radius', p.radius), seg(p.segments ?? 16)).build();
}
export function makeCapsule(p) {
    const r = pos('radius', p.radius);
    const h = pos('height', p.height);
    if (h < r * 2)
        throw new SceneError('E_INVALID_ARGUMENT', 'height must be >= 2*radius', { h, r });
    return new GeoBuilder().capsule(r, h, seg(p.segments ?? 12)).build();
}
export function makeTorus(p) {
    return new GeoBuilder()
        .torus(pos('radius', p.radius), pos('tube', p.tube), seg(p.segments ?? 16), seg(p.ringSegments ?? 8))
        .build();
}
export function makePlane(p) {
    return new GeoBuilder().plane(pos('width', p.width), pos('depth', p.depth)).build();
}
export function makeDisc(p) {
    return new GeoBuilder().disc(pos('radius', p.radius), seg(p.segments ?? 24)).build();
}
export function makeWedge(p) {
    return new GeoBuilder().wedge(pos('width', p.width), pos('height', p.height), pos('depth', p.depth)).build();
}
export function makePyramid(p) {
    return new GeoBuilder().pyramid(pos('width', p.width), pos('height', p.height), pos('depth', p.depth)).build();
}
export function makePrism(p) {
    if (!Array.isArray(p.points) || p.points.length < 3) {
        throw new SceneError('E_INVALID_ARGUMENT', 'points needs at least 3 vertices', { count: p.points?.length ?? 0 });
    }
    return new GeoBuilder().prism(p.points, pos('height', p.height)).build();
}
export function makeTube(p) {
    const r = pos('radius', p.radius);
    const ri = pos('innerRadius', p.innerRadius, true);
    if (ri >= r)
        throw new SceneError('E_INVALID_ARGUMENT', 'innerRadius must be smaller than radius', { r, ri });
    return new GeoBuilder().tube(r, ri, pos('height', p.height), seg(p.segments ?? 20)).build();
}
//# sourceMappingURL=primitives.js.map