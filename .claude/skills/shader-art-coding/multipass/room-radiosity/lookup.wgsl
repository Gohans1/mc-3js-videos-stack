// Image: the solved patches in place of the two-wall estimate.
fn indirectLight(p: vec3f,n: vec3f) -> vec3f { return gatherRoom(p,n); }
fn indirectDebug(p: vec3f,n: vec3f) -> vec3f { return 4.0*gatherRoom(p,n); }
