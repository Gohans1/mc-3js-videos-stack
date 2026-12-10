export const HERO_FBX = `; FBX 7.4.0 project file
; ----------------------------------------------------
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UnitScaleFactor", "double", "Number", "",100
\t}
}
Objects:  {
\tGeometry: 100, "Geometry::HeroGeo", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: 0,0,0,1,0,0,0,2,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t\tGeometryVersion: 124
\t}
\tModel: 200, "Model::HeroMesh", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}
\tGeometry: 150, "Geometry::CrateGeo", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: 0,0,0,2,0,0,0,1,0.5
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t\tGeometryVersion: 124
\t}
\tModel: 250, "Model::Crate", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}
\tNodeAttribute: 301, "NodeAttribute::Hips", "LimbNode" {
\t\tTypeFlags: "Skeleton"
\t}
\tModel: 300, "Model::Hips", "LimbNode" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t}
\tNodeAttribute: 311, "NodeAttribute::Spine", "LimbNode" {
\t\tTypeFlags: "Skeleton"
\t}
\tModel: 310, "Model::Spine", "LimbNode" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",0,1,0
\t\t}
\t}
\tDeformer: 400, "Deformer::HeroSkin", "Skin" {
\t\tVersion: 101
\t\tLink_DeformAcuracy: 50
\t}
\tDeformer: 401, "Deformer::HipsCluster", "Cluster" {
\t\tVersion: 100
\t\tIndexes: *2 {
\t\t\ta: 0,1
\t\t}
\t\tWeights: *2 {
\t\t\ta: 1,1
\t\t}
\t\tTransform: *16 {
\t\t\ta: 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1
\t\t}
\t\tTransformLink: *16 {
\t\t\ta: 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1
\t\t}
\t}
\tDeformer: 402, "Deformer::SpineCluster", "Cluster" {
\t\tVersion: 100
\t\tIndexes: *1 {
\t\t\ta: 2
\t\t}
\t\tWeights: *1 {
\t\t\ta: 1
\t\t}
\t\tTransform: *16 {
\t\t\ta: 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1
\t\t}
\t\tTransformLink: *16 {
\t\t\ta: 1,0,0,0,0,1,0,0,0,0,1,0,0,1,0,1
\t\t}
\t}
\tMaterial: 500, "Material::HeroMat", "" {
\t\tVersion: 102
\t\tShadingModel: "phong"
\t\tProperties70:  {
\t\t\tP: "DiffuseColor", "Color", "", "A",0.8,0.8,0.8
\t\t}
\t}
\tVideo: 510, "Video::HeroTex", "Clip" {
\t\tType: "Clip"
\t\tFileName: "hero.png"
\t\tRelativeFilename: "hero.png"
\t}
\tTexture: 520, "Texture::HeroTex", "" {
\t\tType: "TextureVideoClip"
\t\tVersion: 202
\t\tTextureName: "Texture::HeroTex"
\t\tFileName: "hero.png"
\t\tRelativeFilename: "hero.png"
\t}
\tAnimationStack: 600, "AnimStack::WalkCycle", "" {
\t\tProperties70:  {
\t\t\tP: "LocalStart", "KTime", "Time", "",0
\t\t\tP: "LocalStop", "KTime", "Time", "",69279237000
\t\t}
\t}
\tAnimationLayer: 610, "AnimLayer::BaseLayer", "" {
\t}
\tAnimationCurveNode: 620, "AnimCurveNode::T", "" {
\t\tProperties70:  {
\t\t\tP: "d|X", "Number", "", "A",0
\t\t\tP: "d|Y", "Number", "", "A",0
\t\t\tP: "d|Z", "Number", "", "A",0
\t\t}
\t}
\tAnimationCurve: 630, "AnimCurve::", "" {
\t\tDefault: 0
\t\tKeyVer: 4008
\t\tKeyTime: *2 {
\t\t\ta: 0,69279237000
\t\t}
\t\tKeyValueFloat: *2 {
\t\t\ta: 0,1
\t\t}
\t}
}
Connections:  {
\tC: "OO",200,0
\tC: "OO",100,200
\tC: "OO",500,200
\tC: "OP",520,500,"DiffuseColor"
\tC: "OO",510,520
\tC: "OO",250,0
\tC: "OO",150,250
\tC: "OO",300,0
\tC: "OO",301,300
\tC: "OO",310,300
\tC: "OO",311,310
\tC: "OO",400,100
\tC: "OO",401,400
\tC: "OO",300,401
\tC: "OO",402,400
\tC: "OO",310,402
\tC: "OO",610,600
\tC: "OO",620,610
\tC: "OP",620,300,"Lcl Translation"
\tC: "OP",630,620,"d|Y"
}
`;

export const SKELETON_MIXAMO_FBX = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UnitScaleFactor", "double", "Number", "",100
\t}
}
Objects:  {
\tNodeAttribute: 301, "NodeAttribute::mixamorig:Hips", "LimbNode" {
\t\tTypeFlags: "Skeleton"
\t}
\tModel: 300, "Model::mixamorig:Hips", "LimbNode" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",0,100,0
\t\t}
\t}
\tNodeAttribute: 311, "NodeAttribute::mixamorig:Spine", "LimbNode" {
\t\tTypeFlags: "Skeleton"
\t}
\tModel: 310, "Model::mixamorig:Spine", "LimbNode" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",0,20,0
\t\t}
\t}
\tAnimationStack: 600, "AnimStack::mixamo.com", "" {
\t\tProperties70:  {
\t\t\tP: "LocalStart", "KTime", "Time", "",0
\t\t\tP: "LocalStop", "KTime", "Time", "",46186158000
\t\t}
\t}
\tAnimationLayer: 610, "AnimLayer::BaseLayer", "" {
\t}
\tAnimationCurveNode: 620, "AnimCurveNode::T", "" {
\t\tProperties70:  {
\t\t\tP: "d|X", "Number", "", "A",0
\t\t\tP: "d|Y", "Number", "", "A",100
\t\t\tP: "d|Z", "Number", "", "A",0
\t\t}
\t}
\tAnimationCurve: 630, "AnimCurve::", "" {
\t\tDefault: 0
\t\tKeyVer: 4008
\t\tKeyTime: *2 {
\t\t\ta: 0,46186158000
\t\t}
\t\tKeyValueFloat: *2 {
\t\t\ta: 0,100
\t\t}
\t}
}
Connections:  {
\tC: "OO",300,0
\tC: "OO",301,300
\tC: "OO",310,300
\tC: "OO",311,310
\tC: "OO",610,600
\tC: "OO",620,610
\tC: "OP",620,300,"Lcl Translation"
\tC: "OP",630,620,"d|Z"
}
`;
