//   ▄████  ▄▄    ▄▄ ▄▄▄▄▄▄ ▄▄▄▄▄▄ ▄▄▄▄▄ ▄▄▄▄  ██████ ██████ ▄▄  ▄▄  ▄▄▄▄ ▄▄ ▄▄  ▄▄ ▄▄▄▄▄
//  ██  ▄▄▄ ██    ██   ██     ██   ██▄▄  ██▄█▄   ▄██▀ ██▄▄   ███▄██ ██ ▄▄ ██ ███▄██ ██▄▄  V.0.0.1 alpha
//   ▀███▀  ██▄▄▄ ██   ██     ██   ██▄▄▄ ██ ██  ██▀   ██▄▄▄▄ ██ ▀██ ▀███▀ ██ ██ ▀██ ██▄▄▄  By TonyPonyy

//constantes
const FOG_START_DEFAULT = 30;
const FOG_END_DEFAULT = 80;
const CANVAS_POWER_PREFERENCE_DEFAULT = "high-performance";
const CANVAS_ANTIALIAS_DEFAULT = true;
const MAX_RENDER_DISTANCE_DEFAULT = 100;
const FRUSTUM_MARGIN_DEFAULT = 0.4;
const WATER_SPEED_DEFAULT = 0.05;
const WATER_WAVE_DEFAULT = 0.01;
const ANISOTROPY_DEFAULT = 8;

const CAMERA_NEAR = 0.1;
const CAMERA_MAX_PITCH = 1.4;
const CHUNK_SIZE = 16; // casillas por lado de cada trozo de terreno

// Floats por vértice o por instancia de cada buffer
const TERRAIN_STRIDE = 9; // posición 3, UV 2, normal 3, tile 1
const BLOCK_STRIDE = 5; // posición 3, altura 1, tile 1
const BILLBOARD_STRIDE = 5; // posición 3, escala 1, tile 1
const MODEL_STRIDE = 17; // rotación 9, posición 3, escala 1, opciones 4
const MODEL_VERTEX_STRIDE = 11; // posición 3, UV 2, normal 3, color 3

const NO_ROTATION = { x: 0, y: 0, z: 0 };

// Superficie de una casilla: esquinas en (x, y) del mapa y sus dos triángulos
const CORNER_POS = { nw: [0, 0], ne: [1, 0], se: [1, 1], sw: [0, 1] };
const SPLIT_NW_SE = [["nw", "sw", "se"], ["nw", "se", "ne"]];
const SPLIT_SW_NE = [["sw", "se", "ne"], ["sw", "ne", "nw"]];
// Casillas que tocan una esquina del mapa y qué esquina suya es
const CORNER_CELLS = [[0, 0, "nw"], [-1, 0, "ne"], [0, -1, "sw"], [-1, -1, "se"]];
const byDepthFarFirst = (a, b) => b.depth - a.depth;
const byDepthNearFirst = (a, b) => a.depth - b.depth;

// Datos por instancia que se rellenan en cada frame sin crear arrays nuevos
class InstanceBuffer {
  constructor(gl, stride) {
    this.gl = gl;
    this.stride = stride;
    this.buffer = gl.createBuffer();
    this.data = new Float32Array(stride * 64);
    this.count = 0;
  }

  clear() {
    this.count = 0;
  }

  // Reserva sitio para una instancia y devuelve dónde empieza
  _reserve() {
    const offset = this.count * this.stride;
    if (offset + this.stride > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.count++;
    return offset;
  }

  push(values) {
    this.data.set(values, this._reserve());
  }

  // Igual que push, sin crear un array en cada llamada
  push5(a, b, c, d, e) {
    const offset = this._reserve();
    const data = this.data;
    data[offset] = a;
    data[offset + 1] = b;
    data[offset + 2] = c;
    data[offset + 3] = d;
    data[offset + 4] = e;
  }

  upload() {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      this.data.subarray(0, this.count * this.stride),
      gl.STREAM_DRAW
    );
  }
}

class Glitter7engine {
  constructor(canvas, config = {}) {
    this.canvas = canvas;

    // Configuración
    this.MAX_RENDER_DISTANCE =
      config.maxRenderDistance || MAX_RENDER_DISTANCE_DEFAULT;
    this.FRUSTUM_MARGIN = Number(config.frustumMargin ?? FRUSTUM_MARGIN_DEFAULT);
    this.TILE_SIZE = Number(config.tileSize);
    this.MAP_WIDTH = config.map.mapWidth;
    this.MAP_HEIGHT = config.map.mapHeight;
    this.OUT_LIMIT_TILE = config.out_limit_tile ?? null;
    this.RENDER_SCALE = Number(config.renderScale || 1.0);
    this.MIPMAPS = config.mipmaps ?? true;
    this.ANISOTROPY = config.anisotropy ?? ANISOTROPY_DEFAULT;

    // Cámara. angle: giro; pitch: mirar arriba (+) o abajo (-), en radianes
    this.camera = { x: 0, y: 0, z: 0, angle: 0, pitch: 0, ...config.camera };

    // Tiles
    this.billboard_tiles = config.billboardTiles || [];
    this.block_tiles = config.blockTiles || [];
    this.billboard_tiles_set = new Set(this.billboard_tiles);
    this.block_tiles_set = new Set(this.block_tiles);
    this.tile_heights = config.tileHeights || {};
    this.DEFAULT_BILLBOARD_GROUND = config.defaultBillboardGround || 0;
    this.billboard_ground_tiles = config.billboardGroundTiles || {};
    //aguas
    this.water_tiles = config.waterTiles || [];
    this.water_tiles_set = new Set(this.water_tiles);
    this.WATER_SPEED = config.waterSpeed ?? WATER_SPEED_DEFAULT;
    this.WATER_WAVE = config.waterWave ?? WATER_WAVE_DEFAULT;
    this.time = 0; // Para animaciones
    // Billboards rotables y escalas
    this.rotatable_billboards = config.rotatableBillboards || [];
    this.rotatable_billboards_set = new Set(this.rotatable_billboards);
    this.billboard_scales = config.billboardScales || {}; // {tile: scale}

    //modelos 3d
    this.model3d_tiles = config.model3dTiles || [];
    this.model3d_tiles_set = new Set(this.model3d_tiles);
    this.model3d_config = config.model3dConfig || {}; // {tile: {modelName, scale, rotation, height}}

    // Tipos de rampas posibles
    this.RAMP_ENABLED = config.rampEnabled ?? true;
    // Rampas naturales: todas encajan entre sí, sin dientes, pero los caminos
    // de 1 casilla de ancho se suavizan con el terreno de alrededor
    this.NATURAL_RAMPS = config.naturalRamps ?? false;
    this.RAMP_TYPES = {
      STRAIGHT: "straight", // Rampa recta (2 esquinas altas en el mismo lado)
      INNER_CORNER: "inner", // Esquina interior (3 esquinas altas, 1 baja)
      OUTER_CORNER: "outer", // Esquina exterior (1 esquina alta, 3 bajas)
      DIAGONAL: "diagonal", // 2 esquinas altas opuestas
      NONE: "none",
    };

    // Iluminación
    const light = config.light || {};
    this.ILLUMINATION = light.illumination ?? true;
    this.AMBIENT_LIGHT = light.ambientLight ?? 0.5;
    this.LIGHT_DIFFUSE = light.lightDiffuse ?? 0.7;
    this.lightDir = light.lightDir || [0.3, 0.7, 0.5];

    // Colores del cielo
    const background = config.background || {};
    this.color1 = this.normalizeColor(background.color1 || [0.5, 0.7, 1.0]);
    this.color2 = this.normalizeColor(background.color2 || this.color1);

    // Skydome
    const skydome = config.skydome || {};
    this.SKYDOME_ENABLED = skydome.enabled ?? false;
    this.skydome_rep_h = Number(skydome.rep_h || 1);
    this.skydome_vert_ajust = Number(skydome.rep_v || 1);

    // Niebla
    const fog = config.fog || {};
    this.FOG_ENABLED = fog.enabled ?? true;
    this.FOG_START = fog.start ?? FOG_START_DEFAULT; // Distancia donde empieza la niebla
    this.FOG_END = fog.end ?? FOG_END_DEFAULT; // Distancia donde es niebla completa
    this.FOG_COLOR = fog.color ? this.normalizeColor(fog.color) : this.color1;

    // WebGL Context
    this.gl = this.canvas.getContext("webgl2", {
      alpha: true,
      depth: true,
      stencil: false,
      antialias: config.antialias ?? CANVAS_ANTIALIAS_DEFAULT,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: CANVAS_POWER_PREFERENCE_DEFAULT, //''default',low-power,'high-performance',
      failIfMajorPerformanceCaveat: false, // <-- para que en chrome pueda usar la gpu
    });
    if (!this.gl) {
      throw new Error("Este motor necesita WebGL2 y no está disponible en este navegador");
    }

    // Estado interno
    this.models3D = new Map(); // Modelos cargados
    this.tileCount = 0; // Tiles del spritesheet (0 = sin cargar)
    this.opaqueTiles = new Set(); // Tiles sin transparencias
    this.chunks = new Map(); // Trozos de terreno ya construidos
    this._flatIndependentObjects = [];
    this.lastCamera = this.camera;
    this._visibleBillboards = []; // se reutilizan en cada frame
    this._billboardPool = [];
    this._billboardPoolUsed = 0;
    this._modelCache = new WeakMap(); // datos de los modelos independientes

    // Inicializar
    this.initTextures();
    this.initShaders();
    this.initBuffers();
    this.heightMap = config.heightMap ? this.flipMapX(config.heightMap) : null;
    this.setTileMap(config.map.array);
  }

  flipMapX(map) {
    const flipped = new Array(map.length);
    for (let y = 0; y < this.MAP_HEIGHT; y++)
      for (let x = 0; x < this.MAP_WIDTH; x++)
        flipped[y * this.MAP_WIDTH + x] = map[y * this.MAP_WIDTH + (this.MAP_WIDTH - 1 - x)];
    return flipped;
  }

  setIndependentObjects(objects) {
    this._flatIndependentObjects = objects.flat(2);
  }

  // ============================================
  // TEXTURAS
  // ============================================

  initTextures() {
    const gl = this.gl;
    const setParams = (target, filter, wrap) => {
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
    };

    // Tiles: una capa por tile, así no se mezclan entre ellos al alejarse
    this.spriteTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.spriteTexture);
    setParams(gl.TEXTURE_2D_ARRAY, gl.NEAREST, gl.REPEAT);

    this.tileMapTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tileMapTexture);
    setParams(gl.TEXTURE_2D, gl.NEAREST, gl.CLAMP_TO_EDGE);

    // Normales del terreno por esquina (ver _buildNormalMap)
    this.normalMapTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.normalMapTexture);
    setParams(gl.TEXTURE_2D, gl.LINEAR, gl.CLAMP_TO_EDGE);

    this.skydomeTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.skydomeTexture);
    setParams(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
  }

  _loadImage(source, errorMessage) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(errorMessage));
      image.src = source;
    });
  }

  // Cargar imagen del spritesheet (tiles en fila horizontal)
  async loadSpritesheet(imageSource) {
    const gl = this.gl;
    const image = await this._loadImage(imageSource, "Error al cargar spritesheet");

    const maxLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
    const total = Math.max(1, Math.floor(image.width / this.TILE_SIZE));
    const count = Math.min(total, maxLayers);
    if (count < total) {
      console.warn(`El spritesheet tiene ${total} tiles y la GPU solo admite ${maxLayers}`);
    }

    const tileWidth = image.width / total;
    const width = Math.round(tileWidth);
    const height = image.height;
    const levels = this.MIPMAPS ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1;

    const tileCanvas = document.createElement("canvas");
    tileCanvas.width = width;
    tileCanvas.height = height;
    const ctx = tileCanvas.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;

    // texStorage3D es inmutable: hace falta una textura nueva en cada carga
    gl.deleteTexture(this.spriteTexture);
    this.spriteTexture = gl.createTexture();
    const target = gl.TEXTURE_2D_ARRAY;
    gl.bindTexture(target, this.spriteTexture);
    gl.texStorage3D(target, levels, gl.RGBA8, width, height, count);

    this.opaqueTiles.clear();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    // Alfa premultiplicado: evita bordes oscuros en los sprites lejanos
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (let i = 0; i < count; i++) {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, i * tileWidth, 0, tileWidth, height, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height);
      gl.texSubImage3D(
        target, 0, 0, 0, i, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels
      );
      let opaque = true;
      for (let p = 3; p < pixels.data.length && opaque; p += 4) opaque = pixels.data[p] === 255;
      if (opaque) this.opaqueTiles.add(i + 1);
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    // De cerca píxeles nítidos, de lejos suavizado
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(
      target,
      gl.TEXTURE_MIN_FILTER,
      this.MIPMAPS ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST
    );
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (this.MIPMAPS) {
      gl.generateMipmap(target);
      const ext = gl.getExtension("EXT_texture_filter_anisotropic");
      if (ext && this.ANISOTROPY > 1) {
        const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
        gl.texParameterf(target, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(this.ANISOTROPY, max));
      }
    }

    this.tileCount = count;
    this.invalidateTerrain(); // ahora se sabe qué tiles son opacos
  }

  async loadSkydomeTexture(imageSource) {
    const gl = this.gl;
    const image = await this._loadImage(
      imageSource,
      "Error al cargar textura del skydome"
    );
    gl.bindTexture(gl.TEXTURE_2D, this.skydomeTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  // ============================================
  // SHADERS
  // ============================================

  // Posiciones de los atributos, iguales en todos los programas
  static ATTRIBS = {
    a_position: 0,
    a_texCoord: 1,
    a_normal: 2,
    a_tile: 3,
    a_instance: 4,
    a_color: 5,
    a_rotation: 6, // mat3: ocupa 6, 7 y 8
    a_options: 9,
  };

  initShaders() {
    this.groundProgram = this.createProgram(this.getGroundVS(), this.getGroundFS());
    this.billboardProgram = this.createProgram(this.getBillboardVS(), this.getBillboardFS());
    this.blockProgram = this.createProgram(this.getBlockVS(), this.getBlockFS(true));
    // Sin discard: la GPU puede descartar lo tapado antes de calcular el color
    this.blockOpaqueProgram = this.createProgram(this.getBlockVS(), this.getBlockFS(false));
    this.modelProgram = this.createProgram(this.getModelVS(), this.getModelFS());
    this.skyProgram = this.createProgram(this.getSkyVS(), this.getSkyFS());
    this.skydomeProgram = this.createProgram(this.getGroundVS(), this.getSkydomeFS());
  }

  createShader(type, source) {
    const shader = this.gl.createShader(type);
    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);
    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      console.error("Shader error:", this.gl.getShaderInfoLog(shader));
      throw new Error(this.gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  // Devuelve { program, uniforms: { u_nombre: posición } }
  createProgram(vsSource, fsSource) {
    const gl = this.gl;
    const vs = this.createShader(gl.VERTEX_SHADER, vsSource);
    const fs = this.createShader(gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    for (const [name, location] of Object.entries(Glitter7engine.ATTRIBS)) {
      gl.bindAttribLocation(program, location, name);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("Program error:", gl.getProgramInfoLog(program));
      throw new Error(gl.getProgramInfoLog(program));
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const uniforms = {};
    const uniformCount = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < uniformCount; i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  // Número como literal float de GLSL (1 -> "1.0")
  glslFloat(n) {
    return Number.isInteger(Number(n)) ? Number(n).toFixed(1) : String(Number(n));
  }

  // Trozos de GLSL compartidos por los shaders del mundo
  getFogGLSL() {
    return `
  uniform vec4 u_camera;
  uniform bool u_fogEnabled;
  uniform float u_fogStart;
  uniform float u_fogEnd;
  uniform vec3 u_fogColor;

  // 1 = sin niebla, 0 = niebla completa. Más densa cerca del suelo
  float fogFactor(float depth) {
    if (!u_fogEnabled) return 1.0;
    float heightFactor = 1.0 - clamp(u_camera.z / 10.0, 0.0, 1.0);
    float fogEnd = u_fogEnd * (1.0 + heightFactor * 0.5);
    return clamp((fogEnd - depth) / max(fogEnd - u_fogStart, 0.001), 0.0, 1.0);
  }`;
  }

  getTilesGLSL() {
    return `
  precision highp sampler2DArray;
  uniform sampler2DArray u_tiles;

  // La textura tiene el alfa premultiplicado
  vec4 unpremultiply(vec4 c) {
    return vec4(c.rgb / max(c.a, 0.001), c.a);
  }`;
  }

  getLightGLSL() {
    return `
  uniform vec3 u_lightDir;
  uniform bool u_illumination;
  uniform float u_ambient;
  uniform float u_diffuse;

  // aboveBase: altura del píxel sobre el pie de su pared
  vec3 shade(vec3 color, vec3 normal, float aboveBase) {
    // AO solo en las paredes: más oscuras y más aún al pie de la pared (no de
    // cada nivel: una columna de varios niveles lleva una sola sombra abajo).
    // En rampas y techos no, para que las laderas se vean continuas.
    if (abs(normal.y) < 0.3) {
      color *= 0.93 * mix(0.8, 1.0, smoothstep(0.0, 0.4, max(aboveBase, 0.0)));
    }

    if (u_illumination) {
      color *= u_ambient + max(dot(normal, u_lightDir), 0.0) * u_diffuse;
    }
    return color;
  }`;
  }

  // Terreno precalculado (a_instance constante) y bloques sueltos (instanciados)
  getBlockVS() {
    return `#version 300 es
  in vec3 a_position;
  in vec2 a_texCoord;
  in vec3 a_normal;
  in float a_tile;
  in vec4 a_instance; // posición y altura

  uniform mat4 u_viewProj;

  out vec2 v_texCoord;
  out float v_depth;
  out vec3 v_normal;
  out float v_height;
  out vec2 v_worldXZ;
  out float v_base;
  flat out float v_layer;

  void main() {
    float height = a_instance.w;
    // Las paredes del terreno llevan en la longitud de la normal 1 + la altura
    // de su pie; en los bloques sueltos el pie es la base del bloque
    float normalLength = length(a_normal);
    v_base = normalLength > 1.001 ? normalLength - 1.0 : a_instance.y;
    vec3 worldPos = a_position * vec3(1.0, height, 1.0) + a_instance.xyz;
    gl_Position = u_viewProj * vec4(worldPos, 1.0);

    float isVertical = 1.0 - abs(a_normal.y);
    v_texCoord = vec2(a_texCoord.x, a_texCoord.y * mix(1.0, height, isVertical));
    v_depth = gl_Position.w;
    v_height = worldPos.y;
    v_worldXZ = worldPos.xz;
    v_normal = a_normal;
    v_layer = a_tile - 1.0;
  }`;
  }

  // alphaTest: descartar los píxeles transparentes. Solo hace falta en los
  // tiles con transparencias; sin él la GPU aplica antes la profundidad.
  getBlockFS(alphaTest = true) {
    return `#version 300 es
  precision highp float;
  in vec2 v_texCoord;
  in float v_depth;
  in vec3 v_normal;
  in float v_height;
  in vec2 v_worldXZ;
  in float v_base;
  flat in float v_layer;
  out vec4 outColor;
  uniform sampler2D u_normalMap; // normales del terreno, una por esquina del mapa
  uniform bool u_smoothNormals;
  ${this.getTilesGLSL()}
  ${this.getLightGLSL()}
  ${this.getFogGLSL()}

  void main() {
    vec4 color = unpremultiply(texture(u_tiles, vec3(v_texCoord.x, 1.0 - v_texCoord.y, v_layer)));
    ${alphaTest ? "if (color.a < 0.1) discard;" : ""}
    vec3 normal = normalize(v_normal);
    // Techos y rampas del terreno: normal suavizada, leída por píxel
    if (u_smoothNormals && normal.y > 0.5) {
      vec2 size = vec2(textureSize(u_normalMap, 0));
      normal = normalize(texture(u_normalMap, (v_worldXZ + 0.5) / size).xyz * 2.0 - 1.0);
    }
    vec3 finalColor = shade(color.rgb, normal, v_height - v_base);
    outColor = vec4(mix(u_fogColor, finalColor, fogFactor(v_depth)), 1.0);
  }`;
  }

  getModelVS() {
    return `#version 300 es
  in vec3 a_position;
  in vec2 a_texCoord;
  in vec3 a_normal;
  in vec3 a_color;
  in mat3 a_rotation;
  in vec4 a_instance; // posición y escala
  in vec4 a_options;  // tile, tileRepeat, tileScale, usar materiales

  uniform mat4 u_viewProj;

  out vec2 v_texCoord;
  out float v_depth;
  out vec3 v_normal;
  out float v_height;
  out vec3 v_localPos; // posición local escalada para tileRepeat
  out vec3 v_color;
  out float v_base; // pie del modelo
  flat out vec4 v_options;

  void main() {
    v_base = a_instance.y;
    v_localPos = a_rotation * a_position * a_instance.w;
    vec3 worldPos = v_localPos + a_instance.xyz;
    gl_Position = u_viewProj * vec4(worldPos, 1.0);

    v_texCoord = a_texCoord;
    v_depth = gl_Position.w;
    v_height = worldPos.y;
    v_normal = a_rotation * a_normal;
    v_color = a_color;
    v_options = a_options;
  }`;
  }

  getModelFS() {
    return `#version 300 es
  precision highp float;
  in vec2 v_texCoord;
  in float v_depth;
  in vec3 v_normal;
  in float v_height;
  in vec3 v_localPos;
  in vec3 v_color;
  in float v_base;
  flat in vec4 v_options;
  out vec4 outColor;
  ${this.getTilesGLSL()}
  ${this.getLightGLSL()}
  ${this.getFogGLSL()}

  void main() {
    vec3 normal = normalize(v_normal);
    vec2 uv = vec2(v_texCoord.x, 1.0 - v_texCoord.y);

    if (v_options.y > 0.5) {
      // tileRepeat: la textura se proyecta en mosaico, como en los bloques,
      // sobre el plano que más mira hacia la cara
      vec3 absNormal = abs(normal);
      vec3 p = v_localPos * v_options.z;
      if (absNormal.y >= absNormal.x && absNormal.y >= absNormal.z) uv = p.xz;
      else if (absNormal.x >= absNormal.z) uv = vec2(p.z, 1.0 - p.y);
      else uv = vec2(p.x, 1.0 - p.y);
    }

    vec4 color = unpremultiply(texture(u_tiles, vec3(uv, v_options.x - 1.0)));
    if (v_options.w > 0.5) color = vec4(v_color, 1.0);
    if (color.a < 0.1) discard;
    vec3 finalColor = shade(color.rgb, normal, v_height - v_base);
    outColor = vec4(mix(u_fogColor, finalColor, fogFactor(v_depth)), 1.0);
  }`;
  }

  getBillboardVS() {
    return `#version 300 es
  in vec2 a_position; // -1 a 1
  in vec4 a_instance; // posición de la base y escala
  in float a_tile;

  uniform mat4 u_viewProj;
  uniform vec2 u_cameraRight; // derecha de la cámara en el plano del suelo

  out vec2 v_texCoord;
  out float v_depth;
  flat out float v_layer;

  void main() {
    float side = a_position.x * a_instance.w;
    vec3 worldPos = a_instance.xyz + vec3(
      u_cameraRight.x * side,
      (a_position.y + 1.0) * a_instance.w,
      u_cameraRight.y * side
    );
    gl_Position = u_viewProj * vec4(worldPos, 1.0);
    v_texCoord = (a_position + 1.0) * 0.5;
    v_depth = gl_Position.w;
    v_layer = a_tile - 1.0;
  }`;
  }

  getBillboardFS() {
    return `#version 300 es
  precision highp float;
  in vec2 v_texCoord;
  in float v_depth;
  flat in float v_layer;
  out vec4 outColor;
  ${this.getTilesGLSL()}
  ${this.getFogGLSL()}

  void main() {
    vec2 uv = vec2(v_texCoord.x, 1.0 - v_texCoord.y);
    // Que el borde no coja píxeles del lado contrario
    vec2 halfTexel = 0.5 / vec2(textureSize(u_tiles, 0).xy);
    uv = clamp(uv, halfTexel, 1.0 - halfTexel);

    vec4 color = unpremultiply(texture(u_tiles, vec3(uv, v_layer)));
    if (color.a < 0.1) discard;
    outColor = vec4(mix(u_fogColor, color.rgb, fogFactor(v_depth)), color.a);
  }`;
  }

  getSkyVS() {
    return `#version 300 es
    in vec2 a_position;
    out vec2 v_texCoord;
    void main() {
      v_texCoord = a_position * 0.5 + 0.5;
      gl_Position = vec4(a_position, 0.0, 1.0);
    }`;
  }

  getSkyFS() {
    return `#version 300 es
    precision highp float;
    in vec2 v_texCoord;
    out vec4 outColor;
    uniform vec3 u_color1;
    uniform vec3 u_color2;
    void main() {
      float t = v_texCoord.y;
      outColor = vec4(mix(u_color1, u_color2, t), 1.0);
    }`;
  }

  // Cada píxel mira en qué dirección apunta, con la misma cámara que el
  // suelo: así el cielo gira con el mundo y queda infinitamente lejos.
  getSkydomeFS() {
    return `#version 300 es
  precision highp float;
  in vec3 v_ray; // x, altura, y
  out vec4 outColor;
  uniform sampler2D u_skydomeTexture;

  void main() {
    const float PI = 3.14159265359;
    vec3 ray = normalize(v_ray);
    float u = atan(-ray.z, ray.x) / (2.0 * PI) + 0.5;
    float v = asin(clamp(ray.y, -1.0, 1.0)) / PI + 0.5;
    outColor = texture(u_skydomeTexture, vec2(
      u * ${this.glslFloat(this.skydome_rep_h)},
      v * ${this.glslFloat(this.skydome_vert_ajust)} + 0.15 // mueve la textura: AJUSTABLE
    ));
  }`;
  }

  // El suelo es un rectángulo a pantalla completa: cada píxel lanza un rayo
  // y busca qué casilla toca.
  getGroundVS() {
    return `#version 300 es
  in vec2 a_position;
  uniform vec4 u_camera;
  uniform vec2 u_pitch; // coseno y seno
  out vec3 v_ray; // x, altura, y
  out float v_screenY; // 0 abajo, 1 arriba

  void main() {
    v_screenY = a_position.y * 0.5 + 0.5;
    // Profundidad 1, lo más lejos posible: el suelo se dibuja después de los
    // bloques y la GPU se salta los píxeles que ya tapan
    gl_Position = vec4(a_position, 1.0, 1.0);
    // Inversa de getViewProjection para un punto a profundidad 1
    float right = a_position.x * 0.5;
    float up = (a_position.y - 0.4) * 0.5;
    float forward = u_pitch.x - up * u_pitch.y;
    float cosA = cos(u_camera.w);
    float sinA = sin(u_camera.w);
    v_ray = vec3(
      right * cosA - forward * sinA,
      u_pitch.y + up * u_pitch.x,
      right * sinA + forward * cosA
    );
  }`;
  }

  // Suelo y cielo en una sola pasada a pantalla completa. Se dibuja después
  // de lo opaco, a profundidad 1: los píxeles tapados ni se calculan.
  getGroundFS() {
    const waterChecks =
      this.water_tiles.map((tile) => `tileIndex == ${tile}u`).join(" || ") || "false";
    const outLimit =
      this.OUT_LIMIT_TILE !== null ? `tileIndex = ${this.OUT_LIMIT_TILE}u;` : "";

    return `#version 300 es
  precision highp float;
  precision highp usampler2D;
  in vec3 v_ray;
  in float v_screenY;
  out vec4 outColor;
  uniform usampler2D u_tileMap;
  uniform float u_time;
  uniform float u_waterSpeed;
  uniform float u_waterWave;
  uniform bool u_groundEnabled;
  uniform bool u_gradientEnabled;
  uniform bool u_skydomeEnabled;
  uniform vec3 u_color1;
  uniform vec3 u_color2;
  uniform sampler2D u_skydomeTexture;
  ${this.getTilesGLSL()}
  ${this.getFogGLSL()}

  // top encima de bottom, igual que la mezcla con transparencia
  vec4 over(vec4 top, vec4 bottom) {
    return vec4(mix(bottom.rgb, top.rgb, top.a), top.a + bottom.a * (1.0 - top.a));
  }

  // Degradado y, encima, el skydome: cada píxel mira en qué dirección apunta,
  // así el cielo gira con el mundo y queda infinitamente lejos
  vec4 skyColor() {
    vec4 sky = vec4(0.0);
    if (u_gradientEnabled) sky = vec4(mix(u_color1, u_color2, v_screenY), 1.0);
    if (u_skydomeEnabled) {
      const float PI = 3.14159265359;
      vec3 ray = normalize(v_ray);
      float u = atan(-ray.z, ray.x) / (2.0 * PI) + 0.5;
      float v = asin(clamp(ray.y, -1.0, 1.0)) / PI + 0.5;
      vec4 dome = textureLod(u_skydomeTexture, vec2(
        u * ${this.glslFloat(this.skydome_rep_h)},
        v * ${this.glslFloat(this.skydome_vert_ajust)} + 0.15 // mueve la textura: AJUSTABLE
      ), 0.0);
      sky = over(dome, sky);
    }
    return sky;
  }

  void main() {
    // Distancia hasta el plano del suelo
    float depth = v_ray.y < -0.00001 ? u_camera.z / -v_ray.y : -1.0;
    vec2 world = u_camera.xy + v_ray.xz * depth;
    vec2 gradX = dFdx(world);
    vec2 gradY = dFdy(world);

    vec4 ground = vec4(0.0);
    if (u_groundEnabled && depth > 0.0 && depth <= ${this.glslFloat(this.MAX_RENDER_DISTANCE)}) {
      ivec2 cell = ivec2(floor(world));
      uint tileIndex = 0u;
      if (cell.x >= 0 && cell.y >= 0 && cell.x < ${this.MAP_WIDTH} && cell.y < ${this.MAP_HEIGHT}) {
        tileIndex = texelFetch(u_tileMap, cell, 0).r;
      } else {
        ${outLimit}
      }
      if (tileIndex != 0u) {
        vec2 uv = world;
        if (${waterChecks}) {
          uv.x += u_time * u_waterSpeed;
          uv.y += sin(u_time * 2.0 + world.x * 3.0) * u_waterWave;
        }
        // Con gradientes explícitos no aparecen líneas entre casillas
        vec4 color = unpremultiply(
          textureGrad(u_tiles, vec3(uv, float(tileIndex) - 1.0), gradX, gradY));
        ground = vec4(mix(u_fogColor, color.rgb, fogFactor(depth)), color.a);
      }
    }

    // El cielo solo se calcula donde el suelo no lo tapa del todo
    vec4 result = ground.a < 1.0 ? over(ground, skyColor()) : ground;
    if (result.a <= 0.0) discard;
    outColor = result;
  }`;
  }

  // ============================================
  // BUFFERS
  // ============================================

  initBuffers() {
    const gl = this.gl;
    const { ATTRIBS } = Glitter7engine;

    const staticBuffer = (data) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return buffer;
    };

    this.blockInstances = new InstanceBuffer(gl, BLOCK_STRIDE);
    this.billboardInstances = new InstanceBuffer(gl, BILLBOARD_STRIDE);

    // Rectángulo -1 a 1: suelo, cielo y billboards
    const quad = staticBuffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    this.quadVAO = this._createVAO([{ buffer: quad, stride: 2, attribs: [[ATTRIBS.a_position, 2]] }]);

    this.billboardVAO = this._createVAO([
      { buffer: quad, stride: 2, attribs: [[ATTRIBS.a_position, 2]] },
      {
        buffer: this.billboardInstances.buffer,
        stride: BILLBOARD_STRIDE,
        instanced: true,
        attribs: [[ATTRIBS.a_instance, 4], [ATTRIBS.a_tile, 1]],
      },
    ]);

    // Cubo para los bloques sueltos
    this.blockVAO = this._createVAO([
      {
        buffer: staticBuffer(this.getCubeVertices()),
        stride: 8,
        attribs: [[ATTRIBS.a_position, 3], [ATTRIBS.a_texCoord, 2], [ATTRIBS.a_normal, 3]],
      },
      {
        buffer: this.blockInstances.buffer,
        stride: BLOCK_STRIDE,
        instanced: true,
        attribs: [[ATTRIBS.a_instance, 4], [ATTRIBS.a_tile, 1]],
      },
    ]);

  }

  // sources: [{ buffer, stride (en floats), instanced, attribs: [[posición, tamaño], ...] }]
  // Un tamaño de 9 es una mat3 y ocupa 3 posiciones seguidas
  _createVAO(sources) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    for (const { buffer, stride, instanced, attribs } of sources) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      let offset = 0;
      for (const [location, size] of attribs) {
        const columns = size === 9 ? 3 : 1;
        const columnSize = size / columns;
        for (let c = 0; c < columns; c++) {
          gl.enableVertexAttribArray(location + c);
          gl.vertexAttribPointer(location + c, columnSize, gl.FLOAT, false, stride * 4, offset * 4);
          if (instanced) gl.vertexAttribDivisor(location + c, 1);
          offset += columnSize;
        }
      }
    }
    gl.bindVertexArray(null);
    return vao;
  }

  getCubeVertices() {
    return new Float32Array([
      // Cara frontal (Z+) - Normal: (0, 0, 1)
      -0.5, 0.0, 0.5, 0, 0, 0, 0, 1, 0.5, 0.0, 0.5, 1, 0, 0, 0, 1, 0.5, 1.0,
      0.5, 1, 1, 0, 0, 1, -0.5, 0.0, 0.5, 0, 0, 0, 0, 1, 0.5, 1.0, 0.5, 1, 1, 0,
      0, 1, -0.5, 1.0, 0.5, 0, 1, 0, 0, 1,

      // Cara trasera (Z-) - Normal: (0, 0, -1)
      0.5, 0.0, -0.5, 1, 0, 0, 0, -1, -0.5, 0.0, -0.5, 0, 0, 0, 0, -1, -0.5,
      1.0, -0.5, 0, 1, 0, 0, -1, 0.5, 0.0, -0.5, 1, 0, 0, 0, -1, -0.5, 1.0,
      -0.5, 0, 1, 0, 0, -1, 0.5, 1.0, -0.5, 1, 1, 0, 0, -1,

      // Cara izquierda (X-) - Normal: (-1, 0, 0)
      -0.5, 0.0, -0.5, 0, 0, -1, 0, 0, -0.5, 0.0, 0.5, 1, 0, -1, 0, 0, -0.5,
      1.0, 0.5, 1, 1, -1, 0, 0, -0.5, 0.0, -0.5, 0, 0, -1, 0, 0, -0.5, 1.0, 0.5,
      1, 1, -1, 0, 0, -0.5, 1.0, -0.5, 0, 1, -1, 0, 0,

      // Cara derecha (X+) - Normal: (1, 0, 0)
      0.5, 0.0, 0.5, 0, 0, 1, 0, 0, 0.5, 0.0, -0.5, 1, 0, 1, 0, 0, 0.5, 1.0,
      -0.5, 1, 1, 1, 0, 0, 0.5, 0.0, 0.5, 0, 0, 1, 0, 0, 0.5, 1.0, -0.5, 1, 1,
      1, 0, 0, 0.5, 1.0, 0.5, 0, 1, 1, 0, 0,

      // Cara superior (Y+) - Normal: (0, 1, 0)
      -0.5, 1.0, 0.5, 0, 0, 0, 1, 0, 0.5, 1.0, 0.5, 1, 0, 0, 1, 0, 0.5, 1.0,
      -0.5, 1, 1, 0, 1, 0, -0.5, 1.0, 0.5, 0, 0, 0, 1, 0, 0.5, 1.0, -0.5, 1, 1,
      0, 1, 0, -0.5, 1.0, -0.5, 0, 1, 0, 1, 0,

      // Cara inferior (Y-) - Normal: (0, -1, 0)
      -0.5, 0.0, -0.5, 0, 0, 0, -1, 0, 0.5, 0.0, -0.5, 1, 0, 0, -1, 0, 0.5, 0.0,
      0.5, 1, 1, 0, -1, 0, -0.5, 0.0, -0.5, 0, 0, 0, -1, 0, 0.5, 0.0, 0.5, 1, 1,
      0, -1, 0, -0.5, 0.0, 0.5, 0, 1, 0, -1, 0,
    ]);
  }

  // ============================================
  // MAPA
  // ============================================

  // Actualizar el tilemap (escrito igual que en la configuración)
  setTileMap(tileMap) {
    this.tileMap = this.flipMapX(tileMap);
    this.updateTileMapTexture();
    this.invalidateTerrain();
  }

  setHeightMap(heightMap) {
    this.heightMap = heightMap ? this.flipMapX(heightMap) : null;
    this.updateTileMapTexture();
    this.invalidateTerrain();
  }

  // Obliga a reconstruir el terreno. Hace falta si se cambian a mano
  // this.tileMap, this.heightMap o la configuración de los tiles.
  invalidateTerrain() {
    for (const chunk of this.chunks.values()) {
      for (const mesh of [chunk.opaque, chunk.alpha]) {
        if (!mesh) continue;
        this.gl.deleteVertexArray(mesh.vao);
        this.gl.deleteBuffer(mesh.buffer);
      }
    }
    this.chunks.clear();
    this._solidHeights = new Float32Array(this.MAP_WIDTH * this.MAP_HEIGHT).fill(-1);
    this._surfaces = new Array(this.MAP_WIDTH * this.MAP_HEIGHT);
    this._normalMapDirty = true;
    this._terrainRampEnabled = this.RAMP_ENABLED;
  }

  // Tiles que se ven a ras de suelo (0 = nada, lo tapa un bloque)
  updateTileMapTexture() {
    const gl = this.gl;
    const data = new Uint8Array(this.MAP_WIDTH * this.MAP_HEIGHT);
    for (let i = 0; i < data.length; i++) {
      const tile = this.tileMap[i];
      const raised = this.heightMap ? this.heightMap[i] > 0 : false;

      if (this.isModel3D(tile)) data[i] = this.getModel3DConfig(tile).groundTile || 0;
      else if (raised) data[i] = 0;
      else if (this.isBillboard(tile)) data[i] = this.getBillboardGround(tile);
      else if (this.isBlock(tile)) data[i] = 0;
      else data[i] = tile;
    }

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, this.tileMapTexture);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.R8UI, this.MAP_WIDTH, this.MAP_HEIGHT, 0,
      gl.RED_INTEGER, gl.UNSIGNED_BYTE, data
    );
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  isBillboard(n) {
    return this.billboard_tiles_set.has(n);
  }

  isBlock(n) {
    return this.block_tiles_set.has(n);
  }

  isRotatableBillboard(n) {
    return this.rotatable_billboards_set.has(n);
  }

  isModel3D(n) {
    return this.model3d_tiles_set.has(n);
  }

  getBillboardGround(tile) {
    return this.billboard_ground_tiles[tile] || this.DEFAULT_BILLBOARD_GROUND;
  }

  getModel3DConfig(tile) {
    return (
      this.model3d_config[tile] || {
        modelName: "default",
        scale: 1.0,
        rotation: { x: 0, y: 0, z: 0 },
        height: 0,
        offset: { x: 0, y: 0, z: 0 },
        groundTile: 0,
        tileRepeat: false,
        tileScale: 1.0,   
      }
    );
  }

  getRotatedBillboardSprite(
    baseTile,
    cameraAngle,
    billboardX,
    billboardY,
    fixedOrientation = null
  ) {
    let relativeAngle;
    let needsMapping = false;

    if (fixedOrientation !== null) {
      // Usar la orientación fija del billboard
      // El billboard "mira" en la dirección fixedOrientation
      // Calculamos el ángulo relativo a la cámara
      relativeAngle = fixedOrientation - cameraAngle;
    } else {
      // El billboard siempre mira hacia la cámara (comportamiento automático)
      // Calculamos desde dónde viene la cámara respecto al billboard
      const dx = this.lastCamera.x - billboardX;
      const dy = this.lastCamera.y - billboardY;
      const angleFromBillboardToCamera = Math.atan2(dy, dx);
      relativeAngle = angleFromBillboardToCamera;
      needsMapping = true; // Solo los billboards automáticos necesitan el mapeo invertido
    }

    // Normalizar el ángulo relativo (0 a 2π)
    while (relativeAngle < 0) relativeAngle += Math.PI * 2;
    while (relativeAngle >= Math.PI * 2) relativeAngle -= Math.PI * 2;

    // Dividir en 4 cuadrantes (cada uno de 90 grados = π/2)
    const quadrant =
      Math.floor((relativeAngle + Math.PI / 4) / (Math.PI / 2)) % 4;

    let spriteOffset;
    if (needsMapping) {
      // Para billboards automáticos (del tilemap), invertir izquierda/derecha
      // Asumiendo que tus sprites están ordenados: frente, derecha, atrás, izquierda
      const spriteMap = [0, 3, 2, 1];
      spriteOffset = spriteMap[quadrant];
    } else {
      // Para billboards con orientación fija, usar directamente el cuadrante
      spriteOffset = quadrant;
    }

    // Retornar el tile base + offset del sprite correcto
    return baseTile + spriteOffset;
  }

  // ============================================
  // CONTENIDO DE CADA CASILLA
  // ============================================

  isInsideMap(x, y) {
    return x >= 0 && y >= 0 && x < this.MAP_WIDTH && y < this.MAP_HEIGHT;
  }

  // Todo lo que hay en una casilla: bloques, rampas, modelos y billboards.
  // En todos x, z son la posición en el mapa e y la altura.
  getCellObjects(mapX, mapY) {
    const inside = this.isInsideMap(mapX, mapY);
    const tile = inside ? this.tileMap[mapY * this.MAP_WIDTH + mapX] : this.OUT_LIMIT_TILE;
    const objects = [];
    if (!tile) return objects;

    const height = this.getHeightAt(mapX, mapY);
    const x = mapX + 0.5;
    const z = mapY + 0.5;

    if (this.isModel3D(tile)) {
      const config = this.getModel3DConfig(tile);
      const modelHeight = config.height !== undefined ? config.height : height;
      const offset = config.offset || { x: 0, y: 0, z: 0 };

      let y = 0;
      if (config.groundTile && modelHeight > 0) {
        y = this._pushColumn(objects, mapX, mapY, modelHeight, config.groundTile);
      }
      objects.push({
        type: "model3d",
        modelName: config.modelName,
        x: x + offset.x,
        y: y + offset.y,
        z: z + offset.z,
        tile,
        scale: config.scale || 1.0,
        rotation: config.rotation,
        tileRepeat: config.tileRepeat,
        tileScale: config.tileScale,
      });
    } else if (this.isBillboard(tile)) {
      const groundTile = this.getBillboardGround(tile);
      let y = height;
      if (groundTile && height > 0) {
        y = this._pushColumn(objects, mapX, mapY, height, groundTile);
        if (y === height && this.isBlock(groundTile)) y += this.tile_heights[groundTile] || 0;
      }
      objects.push({
        type: "billboard",
        x,
        y,
        z,
        tile,
        scale: this.billboard_scales[tile] || 1.0,
      });
    } else if (height > 0) {
      this._pushColumn(objects, mapX, mapY, height, tile);
    } else if (this.isBlock(tile)) {
      objects.push({ type: "block", x, y: 0, z, tile, height: this.tile_heights[tile] || 1.0 });
    }
    return objects;
  }

  // Añade el bloque o la rampa que llega hasta esa altura.
  // Devuelve la altura en el centro de la casilla.
  _pushColumn(objects, mapX, mapY, height, tile) {
    const x = mapX + 0.5;
    const z = mapY + 0.5;
    const rampInfo = this.RAMP_ENABLED ? this.getRampType(mapX, mapY, height) : null;

    if (!rampInfo || rampInfo.type === this.RAMP_TYPES.NONE) {
      // Rampas naturales: si todas las esquinas bajan, la casilla queda un nivel más abajo
      const { nw, ne, se, sw } = rampInfo ? rampInfo.corners : {};
      const top = this.NATURAL_RAMPS && rampInfo && nw + ne + se + sw === 0 ? height - 1 : height;
      if (top > 0) objects.push({ type: "block", x, y: 0, z, tile, height: top });
      return top;
    }

    const baseHeight = height - 1;
    if (baseHeight > 0) {
      objects.push({ type: "block", x, y: 0, z, tile, height: baseHeight, covered: true });
    }
    objects.push({ type: "ramp", x, y: baseHeight, z, tile, rampInfo });
    return baseHeight + this.getRampHeight(rampInfo, 0.5, 0.5);
  }

  // Altura del terreno tal y como se dibuja, con rampas, en coordenadas del motor
  getSurfaceHeight(x, y) {
    const mapX = Math.floor(x);
    const mapY = Math.floor(y);
    if (!this.isInsideMap(mapX, mapY)) return 0;
    if (this._terrainRampEnabled !== this.RAMP_ENABLED) this.invalidateTerrain();

    const cell = this._getSurfaceCell(mapX, mapY);
    if (!cell.rampInfo) return cell.top;
    return Math.max(cell.top, cell.rampY + this.getRampHeight(cell.rampInfo, x - mapX, y - mapY));
  }

  // Lo que forma la superficie de una casilla (dentro del mapa), calculado una vez
  _getSurfaceCell(mapX, mapY) {
    const index = mapY * this.MAP_WIDTH + mapX;
    let cell = this._surfaces[index];
    if (cell === undefined) {
      cell = { top: 0, rampY: 0, rampInfo: null, corners: null, opaque: false };
      let solid = 0, total = 0;
      for (const obj of this.getCellObjects(mapX, mapY)) {
        if (obj.type === "block") cell.top = Math.max(cell.top, obj.y + obj.height);
        else if (obj.type === "ramp") {
          cell.rampY = obj.y;
          cell.rampInfo = obj.rampInfo;
        } else continue;
        total++;
        if (this.opaqueTiles.has(obj.tile)) solid++;
      }
      cell.opaque = total > 0 && solid === total; // tapa lo que tiene detrás
      this._surfaces[index] = cell;
    }
    return cell;
  }

  // Alturas de las 4 esquinas de la superficie de una casilla y por qué
  // diagonal se parte. null fuera del mapa.
  _getTopCorners(mapX, mapY) {
    if (!this.isInsideMap(mapX, mapY)) return null;
    const cell = this._getSurfaceCell(mapX, mapY);
    if (!cell.corners) {
      if (cell.rampInfo) {
        const c = cell.rampInfo.corners;
        const y = cell.rampY;
        cell.corners = {
          nw: y + c.nw, ne: y + c.ne, se: y + c.se, sw: y + c.sw,
          splitNwSe: this._rampSplitsNwSe(c),
        };
      } else {
        const h = cell.top;
        cell.corners = { nw: h, ne: h, se: h, sw: h, splitNwSe: false };
      }
    }
    return cell.corners;
  }

  // Textura con la normal del terreno en cada esquina del mapa. Los techos y
  // las rampas la leen por píxel con filtrado bilineal: la luz cambia de forma
  // continua por las laderas, sin cortes en las diagonales de los triángulos.
  // Cada esquina promedia la pendiente de las casillas que la comparten a la
  // misma altura (la más alta): los escalones y acantilados no se mezclan.
  _buildNormalMap() {
    const gl = this.gl;
    const W = this.MAP_WIDTH + 1;
    const H = this.MAP_HEIGHT + 1;
    const data = new Uint8Array(W * H * 4);
    const surfaces = [];
    for (let gz = 0; gz < H; gz++) {
      for (let gx = 0; gx < W; gx++) {
        surfaces.length = 0;
        let top = -Infinity;
        for (const [cx, cz, corner] of CORNER_CELLS) {
          const s = this._getTopCorners(gx + cx, gz + cz);
          if (!s) continue;
          surfaces.push(s, corner);
          top = Math.max(top, s[corner]);
        }
        let dx = 0, dz = 0, count = 0;
        for (let k = 0; k < surfaces.length; k += 2) {
          const s = surfaces[k];
          if (Math.abs(s[surfaces[k + 1]] - top) > 1e-4) continue;
          // Pendiente media de la casilla: hacia el este (x) y hacia el sur (y)
          dx += (s.ne + s.se - s.nw - s.sw) / 2;
          dz += (s.sw + s.se - s.nw - s.ne) / 2;
          count++;
        }
        if (count) {
          dx /= count;
          dz /= count;
        }
        const len = Math.hypot(dx, 1, dz);
        const i = (gz * W + gx) * 4;
        data[i] = Math.round((-dx / len * 0.5 + 0.5) * 255);
        data[i + 1] = Math.round((1 / len * 0.5 + 0.5) * 255);
        data[i + 2] = Math.round((-dz / len * 0.5 + 0.5) * 255);
        data[i + 3] = 255;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.normalMapTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this._normalMapDirty = false;
  }

  // Altura mínima de la superficie de la casilla vecina en el borde que
  // comparte con esta (0 si tiene transparencias). Lo que queda por debajo
  // de esa altura en este lado no se ve: no hace falta dibujarlo.
  _getNeighborEdgeHeight(mapX, mapY, dx, dz) {
    const nx = mapX + dx;
    const nz = mapY + dz;
    if (!this.isInsideMap(nx, nz) || !this._getSurfaceCell(nx, nz).opaque) return 0;
    const c = this._getTopCorners(nx, nz);
    if (dz === 1) return Math.min(c.nw, c.ne); // vecina al sur: su borde norte
    if (dz === -1) return Math.min(c.sw, c.se);
    if (dx === 1) return Math.min(c.nw, c.sw);
    return Math.min(c.ne, c.se);
  }

  // Hasta qué altura la casilla es un bloque macizo sin transparencias.
  // Lo que queda por debajo en las casillas vecinas no se ve.
  _getSolidHeight(mapX, mapY) {
    if (!this.isInsideMap(mapX, mapY)) return 0;
    const index = mapY * this.MAP_WIDTH + mapX;
    if (this._solidHeights[index] < 0) {
      let solid = 0;
      for (const obj of this.getCellObjects(mapX, mapY)) {
        if (obj.type === "block" && this.opaqueTiles.has(obj.tile)) {
          solid = Math.max(solid, obj.height);
        }
      }
      this._solidHeights[index] = solid;
    }
    return this._solidHeights[index];
  }

  // ============================================
  // TERRENO POR TROZOS
  // ============================================

  _getChunk(chunkX, chunkY) {
    const key = chunkY * 65536 + chunkX;
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = this._buildChunk(chunkX, chunkY);
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  // La geometría de 16x16 casillas se calcula una vez y se dibuja de golpe
  _buildChunk(chunkX, chunkY) {
    // Lo opaco y lo que tiene transparencias van en mallas separadas:
    // lo opaco se dibuja con un shader sin discard, que es más rápido
    const verts = { opaque: [], alpha: [] };
    const models = [];
    const billboards = [];
    const x0 = chunkX * CHUNK_SIZE;
    const y0 = chunkY * CHUNK_SIZE;
    // Techos de los bloques: se juntan al final en rectángulos grandes
    const topTiles = new Int32Array(CHUNK_SIZE * CHUNK_SIZE); // 0 = sin techo
    const topHeights = new Float32Array(CHUNK_SIZE * CHUNK_SIZE);

    for (let y = y0; y < Math.min(y0 + CHUNK_SIZE, this.MAP_HEIGHT); y++) {
      for (let x = x0; x < Math.min(x0 + CHUNK_SIZE, this.MAP_WIDTH); x++) {
        for (const obj of this.getCellObjects(x, y)) {
          if (obj.type === "block") {
            this._bakeBlockWalls(verts, obj, x, y);
            if (!obj.covered) {
              const top = obj.y + obj.height;
              const i = (y - y0) * CHUNK_SIZE + (x - x0);
              topTiles[i] = obj.tile;
              topHeights[i] = top;
            }
          } else if (obj.type === "ramp") this._bakeRamp(verts, obj, x, y);
          else if (obj.type === "model3d") models.push(obj);
          else billboards.push(obj);
        }
      }
    }
    this._bakeTops(verts, topTiles, topHeights, x0, y0);

    return {
      models,
      billboards,
      opaque: this._createTerrainMesh(verts.opaque),
      alpha: this._createTerrainMesh(verts.alpha),
    };
  }

  // { vao, buffer, vertexCount } con los vértices del terreno, o null si no hay
  _createTerrainMesh(verts) {
    if (!verts.length) return null;
    const gl = this.gl;
    const { ATTRIBS } = Glitter7engine;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    const vao = this._createVAO([
      {
        buffer,
        stride: TERRAIN_STRIDE,
        attribs: [
          [ATTRIBS.a_position, 3],
          [ATTRIBS.a_texCoord, 2],
          [ATTRIBS.a_normal, 3],
          [ATTRIBS.a_tile, 1],
        ],
      },
    ]);
    return { vao, buffer, vertexCount: verts.length / TERRAIN_STRIDE };
  }

  // Vértices de la malla del terreno: p = [x, altura, y, u, v, nx, ny, nz].
  // verts = { opaque, alpha }: cada tile va a la suya.
  // Las caras delanteras van en sentido horario en pantalla (frontFace CW).
  // Los tiles con transparencias se ven por dentro: llevan también la cara de atrás.
  _pushQuad(verts, tile, a, b, c, d) {
    const opaque = this.opaqueTiles.has(tile);
    const out = opaque ? verts.opaque : verts.alpha;
    const order = opaque ? [a, b, c, a, c, d] : [a, b, c, a, c, d, a, c, b, a, d, c];
    for (const p of order) out.push(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], tile);
  }

  // Une los techos contiguos de igual altura y tile en un solo rectángulo.
  // La textura se repite (REPEAT), así que cada casilla se sigue viendo igual.
  _bakeTops(verts, tiles, heights, x0, y0) {
    const N = CHUNK_SIZE;
    const done = new Uint8Array(N * N);
    for (let row = 0; row < N; row++) {
      for (let col = 0; col < N; col++) {
        const i = row * N + col;
        const tile = tiles[i];
        if (!tile || done[i]) continue;
        const h = heights[i];
        const same = (j) => !done[j] && tiles[j] === tile && heights[j] === h;

        let w = 1;
        while (col + w < N && same(i + w)) w++;
        let d = 1;
        grow: while (row + d < N) {
          for (let k = 0; k < w; k++) if (!same(i + d * N + k)) break grow;
          d++;
        }
        for (let r = 0; r < d; r++) done.fill(1, i + r * N, i + r * N + w);

        const [l, r, n, s] = [x0 + col, x0 + col + w, y0 + row, y0 + row + d];
        this._pushQuad(
          verts, tile,
          [l, h, s, 0, 0, 0, 1, 0], [r, h, s, w, 0, 0, 1, 0], [r, h, n, w, d, 0, 1, 0], [l, h, n, 0, d, 0, 1, 0]
        );
      }
    }
  }

  _bakeBlockWalls(verts, { x, y, z, tile, height }, mapX, mapY) {
    const top = y + height;
    const [l, r, n, s] = [x - 0.5, x + 0.5, z - 0.5, z + 0.5];

    // Cada lateral empieza donde termina lo que tapa la casilla vecina
    const wall = (dx, dz, ax, az, au, bx, bz, bu) => {
      const bottom = Math.max(
        y, this._getSolidHeight(mapX + dx, mapY + dz), this._getNeighborEdgeHeight(mapX, mapY, dx, dz)
      );
      if (bottom >= top) return;
      const [v0, v1] = [bottom - y, height];
      // Normal de longitud 1 + bottom: el shader saca de ahí el pie de la pared
      const [nx, nz] = [dx * (1 + bottom), dz * (1 + bottom)];
      this._pushQuad(
        verts, tile,
        [ax, bottom, az, au, v0, nx, 0, nz], [bx, bottom, bz, bu, v0, nx, 0, nz],
        [bx, top, bz, bu, v1, nx, 0, nz], [ax, top, az, au, v1, nx, 0, nz]
      );
    };
    wall(0, 1, l, s, 0, r, s, 1);
    wall(0, -1, r, n, 1, l, n, 0);
    wall(-1, 0, l, n, 0, l, s, 1);
    wall(1, 0, r, s, 0, r, n, 1);
  }

  _bakeRamp(verts, { x, y, z, tile, rampInfo }, mapX, mapY) {
    const v = this.getRampVertices(rampInfo);
    // Con transparencias, cada triángulo también al revés (vértices 0, 2, 1)
    const opaque = this.opaqueTiles.has(tile);
    const out = opaque ? verts.opaque : verts.alpha;
    const orders = opaque ? [[0, 8, 16]] : [[0, 8, 16], [0, 16, 8]];
    for (let t = 0; t < v.length; t += 24) {
      const isWall = v[t + 6] === 0;
      let normalScale = 1;
      if (isWall) {
        // Lateral tapado por la casilla vecina: no se dibuja
        const [dx, dz] = [v[t + 5], v[t + 7]];
        const top = y + Math.max(v[t + 1], v[t + 9], v[t + 17]);
        const solid = this._getSolidHeight(mapX + dx, mapY + dz);
        const edge = this._getNeighborEdgeHeight(mapX, mapY, dx, dz);
        if (solid >= y + 1) continue;
        if (edge >= top) continue;
        // Sigue la pared del bloque de debajo: el mismo pie (ver _bakeBlockWalls)
        normalScale = 1 + Math.max(0, solid, edge);
      }
      for (const order of orders) {
        for (const k of order) {
          const i = t + k;
          out.push(x + v[i], y + v[i + 1], z + v[i + 2]);
          out.push(v[i + 3], v[i + 4], v[i + 5] * normalScale, v[i + 6] * normalScale, v[i + 7] * normalScale, tile);
        }
      }
    }
  }

  // ============================================
  // RAMPAS
  // ============================================

  getRampType(x, y, currentHeight) {
    if (this.NATURAL_RAMPS) return this._getNaturalRampType(x, y, currentHeight);
    const diff = (dx, dy) => this.getHeightAt(x + dx, y + dy) - currentHeight;
    const isLow = (dx, dy) => diff(dx, dy) === -1;

    const north = isLow(0, -1);
    const east = isLow(1, 0);
    const south = isLow(0, 1);
    const west = isLow(-1, 0);

    let corners = {
      nw: north || west || isLow(-1, -1) ? 0 : 1,
      ne: north || east || isLow(1, -1) ? 0 : 1,
      se: south || east || isLow(1, 1) ? 0 : 1,
      sw: south || west || isLow(-1, 1) ? 0 : 1,
    };

    // Rampa de paso: un lado baja 1 y el opuesto sube 1. Sube recta aunque
    // los laterales también bajen, para no dejar un escalón en el camino.
    const toNorth = south && diff(0, -1) === 1;
    const toSouth = north && diff(0, 1) === 1;
    const toEast = west && diff(1, 0) === 1;
    const toWest = east && diff(-1, 0) === 1;
    if ((toNorth || toSouth) !== (toEast || toWest)) {
      corners = {
        nw: toNorth || toWest ? 1 : 0,
        ne: toNorth || toEast ? 1 : 0,
        se: toSouth || toEast ? 1 : 0,
        sw: toSouth || toWest ? 1 : 0,
      };
    }

    // Las 4 bajas: no cabe la pendiente completa (pasillos de 1 de ancho).
    // Se sube hacia los lados que no bajan, si los hay.
    if (corners.nw + corners.ne + corners.se + corners.sw === 0) {
      const lowCount = north + east + south + west;
      if (lowCount === 1) {
        corners = {
          nw: north || west ? 0 : 1,
          ne: north || east ? 0 : 1,
          se: south || east ? 0 : 1,
          sw: south || west ? 0 : 1,
        };
      } else if (lowCount === 2 || lowCount === 3) {
        corners = {
          nw: north && west ? 0 : 1,
          ne: north && east ? 0 : 1,
          se: south && east ? 0 : 1,
          sw: south && west ? 0 : 1,
        };
      }
    }

    const { nw, ne, se, sw } = corners;
    const highCount = nw + ne + se + sw;

    let type = this.RAMP_TYPES.NONE;
    if (highCount === 1) type = this.RAMP_TYPES.OUTER_CORNER;
    else if (highCount === 3) type = this.RAMP_TYPES.INNER_CORNER;
    else if (highCount === 2)
      type = nw === se ? this.RAMP_TYPES.DIAGONAL : this.RAMP_TYPES.STRAIGHT;

    return { type, corners };
  }

  // Altura de cada esquina según las 4 casillas que la tocan: la más baja,
  // pero nunca más de 1 por debajo de la más alta (así una rampa de 1 a 2 y
  // otra de 0 a 1 se encuentran a altura 1). Las casillas más de 1 nivel por
  // debajo de esta son un acantilado y no cuentan. Las casillas vecinas ven
  // igual las esquinas que comparten: sus rampas encajan, sin dientes.
  _getNaturalRampType(x, y, h) {
    const corner = (ox, oy) => {
      let low = Infinity;
      let high = -Infinity;
      for (let j = 0; j <= 1; j++) {
        for (let i = 0; i <= 1; i++) {
          const n = this.getHeightAt(x + ox + i, y + oy + j);
          high = Math.max(high, n);
          if (n >= h - 1) low = Math.min(low, n);
        }
      }
      return Math.max(low, high - 1) >= h ? 1 : 0; // 0: baja hasta la base de la rampa
    };
    const corners = { nw: corner(-1, -1), ne: corner(0, -1), se: corner(0, 0), sw: corner(-1, 0) };
    const { nw, ne, se, sw } = corners;
    const highCount = nw + ne + se + sw;

    let type = this.RAMP_TYPES.NONE; // 4 altas: bloque; 4 bajas: un nivel más abajo
    if (highCount === 1) type = this.RAMP_TYPES.OUTER_CORNER;
    else if (highCount === 3) type = this.RAMP_TYPES.INNER_CORNER;
    else if (highCount === 2)
      type = nw === se ? this.RAMP_TYPES.DIAGONAL : this.RAMP_TYPES.STRAIGHT;
    return { type, corners };
  }

  getHeightAt(x, y) {
    if (!this.heightMap || x < 0 || y < 0 || x >= this.MAP_WIDTH || y >= this.MAP_HEIGHT)
      return 0;
    return this.heightMap[y * this.MAP_WIDTH + x] || 0;
  }

  // Diagonal por la que se parte la cara superior: la que pasa por la esquina
  // distinta a las demás, para que cada mitad continúe la rampa recta vecina.
  _rampSplitsNwSe({ nw, ne, se, sw }) {
    const highCount = nw + ne + se + sw;
    if (highCount === 2) return nw === 1 && se === 1;
    return nw !== se;
  }

  // Altura (0-1) de la rampa en un punto de la casilla (u hacia el este, v hacia el sur)
  getRampHeight({ corners }, u, v) {
    const { nw, ne, se, sw } = corners;
    if (this._rampSplitsNwSe(corners)) {
      return v >= u
        ? nw + (sw - nw) * v + (se - sw) * u
        : nw + (ne - nw) * u + (se - ne) * v;
    }
    return u + v <= 1
      ? nw + (ne - nw) * u + (sw - nw) * v
      : se + (sw - se) * (1 - u) + (ne - se) * (1 - v);
  }

  // 8 floats por vértice: posición (3), UV (2), normal (3)
  getRampVertices({ corners }) {
    // norte = Z-, este = X+
    const nw = [-0.5, corners.nw, -0.5];
    const ne = [0.5, corners.ne, -0.5];
    const se = [0.5, corners.se, 0.5];
    const sw = [-0.5, corners.sw, 0.5];
    const verts = [];

    // Cara superior, con la misma orientación de textura que el cubo
    const top = (a, b, c) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const len = Math.hypot(n[0], n[1], n[2]);
      for (const p of [a, b, c])
        verts.push(...p, p[0] + 0.5, 0.5 - p[2], n[0] / len, n[1] / len, n[2] / len);
    };

    if (this._rampSplitsNwSe(corners)) {
      top(nw, sw, se);
      top(nw, se, ne);
    } else {
      top(sw, se, ne);
      top(sw, ne, nw);
    }

    // Laterales: del suelo de la rampa hasta su borde superior
    const wall = (a, b, normal, getU) => {
      if (a[1] + b[1] === 0) return;
      const a0 = [a[0], 0, a[2]];
      const b0 = [b[0], 0, b[2]];
      for (const p of [a0, b0, b, a0, b, a])
        verts.push(...p, getU(p), p[1], ...normal);
    };

    wall(ne, nw, [0, 0, -1], (p) => p[0] + 0.5);
    wall(sw, se, [0, 0, 1], (p) => p[0] + 0.5);
    wall(nw, sw, [-1, 0, 0], (p) => p[2] + 0.5);
    wall(se, ne, [1, 0, 0], (p) => 0.5 - p[2]);

    return new Float32Array(verts);
  }

  // ============================================
  // CÁMARA Y PROYECCIÓN
  // ============================================

  // Prepara los datos de la cámara que se usan durante todo el frame
  _updateView(camera) {
    const pitch = Math.max(-CAMERA_MAX_PITCH, Math.min(CAMERA_MAX_PITCH, camera.pitch || 0));
    this.view = {
      cosA: Math.cos(camera.angle),
      sinA: Math.sin(camera.angle),
      cosP: Math.cos(pitch),
      sinP: Math.sin(pitch),
      cullSlope: 0.5 + this.FRUSTUM_MARGIN,
    };
    this.view.cullRadius = Math.sqrt(1 + this.view.cullSlope * this.view.cullSlope);
    this.view.matrix = this.getViewProjection(camera);
  }

  // Matriz que pasa de mundo (x, altura, y) a pantalla.
  // 90 grados / 2 de lado a lado (x = ±profundidad / 2) y horizonte al 30 %.
  getViewProjection(camera) {
    const { cosA, sinA, cosP, sinP } = this.view;
    const near = CAMERA_NEAR;
    const far = this.MAX_RENDER_DISTANCE;

    // Ejes de la cámara en el mundo: derecha, adelante y arriba
    const right = [cosA, 0, sinA];
    const forward = [-sinA * cosP, sinP, cosA * cosP];
    const up = [sinA * sinP, cosP, -cosA * sinP];
    const position = [camera.x, camera.z, camera.y];

    const a = (far + near) / (far - near);
    const b = (-2 * far * near) / (far - near);
    const m = new Float32Array(16);
    const setRow = (row, axis, extra) => {
      for (let i = 0; i < 3; i++) m[i * 4 + row] = axis[i];
      m[12 + row] =
        extra - axis[0] * position[0] - axis[1] * position[1] - axis[2] * position[2];
    };
    setRow(0, right.map((v) => v * 2), 0);
    setRow(1, up.map((v, i) => v * 2 + forward[i] * 0.4), 0);
    setRow(2, forward.map((v) => v * a), b);
    setRow(3, forward, 0);
    return m;
  }

  // Profundidad de un punto respecto a la cámara
  _getDepth(camera, x, y, z) {
    const { cosA, sinA, cosP, sinP } = this.view;
    return (-(x - camera.x) * sinA + (z - camera.y) * cosA) * cosP + (y - camera.z) * sinP;
  }

  // ¿Puede verse una esfera? Solo mira los lados, lo cercano y lo lejano
  _isVisible(camera, x, y, z, radius) {
    const depth = this._getDepth(camera, x, y, z);
    if (depth < -radius || depth > this.MAX_RENDER_DISTANCE + radius) return false;
    const view = this.view;
    const side = Math.abs((x - camera.x) * view.cosA + (z - camera.y) * view.sinA);
    return side - depth * view.cullSlope <= radius * view.cullRadius;
  }

  // ============================================
  // RENDER
  // ============================================

  render(independentObjects = [], renderSky = true) {
    const gl = this.gl;
    this.time += 0.016;
    const camera = this.camera;
    this.lastCamera = camera;
    this._updateView(camera);
    if (this._terrainRampEnabled !== this.RAMP_ENABLED) this.invalidateTerrain();

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.frontFace(gl.CW); // así están escritas las mallas del motor
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    // El canal alfa se trata aparte para que el canvas no quede transparente
    gl.blendFuncSeparate(
      gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA
    );

    if (this.tileCount === 0) {
      // Sin spritesheet todavía: solo el cielo
      gl.disable(gl.BLEND);
      this.renderGround(camera, false, renderSky);
    } else {
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      const chunks = this._collect(
        camera,
        independentObjects.length ? independentObjects : this._flatIndependentObjects
      );

      // 1. Lo opaco, de cerca a lejos: lo tapado se descarta antes de calcularlo
      gl.disable(gl.BLEND);
      this._drawBlocks(camera, chunks);
      this._drawModels(camera);

      // 2. Suelo y cielo, al fondo del todo: solo donde no hay nada delante
      gl.depthMask(false);
      this.renderGround(camera, true, renderSky);
      gl.depthMask(true);

      // 3. Lo que tiene transparencia, encima
      gl.enable(gl.BLEND);
      this._drawBillboards(camera);
      gl.disable(gl.DEPTH_TEST);
    }
    gl.bindVertexArray(null);
  }

  // Reúne lo visible en los buffers de instancias. Devuelve los trozos de terreno.
  _collect(camera, independentObjects) {
    this.blockInstances.clear();
    this.billboardInstances.clear();
    for (const model of this.models3D.values()) model.instances.clear();
    this._visibleBillboards.length = 0;
    this._billboardPoolUsed = 0;

    const visibleChunks = [];

    // Terreno
    const max = this.MAX_RENDER_DISTANCE;
    const range = (center, size) => [
      Math.max(0, Math.floor((center - max) / CHUNK_SIZE)),
      Math.min(Math.ceil(size / CHUNK_SIZE) - 1, Math.floor((center + max) / CHUNK_SIZE)),
    ];
    const [minX, maxX] = range(camera.x, this.MAP_WIDTH);
    const [minY, maxY] = range(camera.y, this.MAP_HEIGHT);
    const half = CHUNK_SIZE / 2;
    // Mirando arriba o abajo la altura influye: se amplía el margen
    const radius = half * Math.SQRT2 + Math.abs(this.view.sinP) * (this._getMaxHeight() + camera.z);
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const x = cx * CHUNK_SIZE + half;
        const z = cy * CHUNK_SIZE + half;
        if (!this._isVisible(camera, x, camera.z, z, radius)) continue;
        const chunk = this._getChunk(cx, cy);
        if (chunk.opaque || chunk.alpha) {
          chunk.depth = this._getDepth(camera, x, camera.z, z);
          visibleChunks.push(chunk);
        }
        for (const obj of chunk.models) this._addModel(camera, obj, true);
        for (const obj of chunk.billboards) this._addCellObject(camera, obj);
      }
    }

    visibleChunks.sort(byDepthNearFirst);

    // Fuera del mapa solo hay objetos si el tile del límite no es de suelo
    const limit = this.OUT_LIMIT_TILE;
    if (limit && (this.isBlock(limit) || this.isBillboard(limit) || this.isModel3D(limit))) {
      for (let y = Math.floor(camera.y - max); y <= camera.y + max; y++) {
        for (let x = Math.floor(camera.x - max); x <= camera.x + max; x++) {
          if (this.isInsideMap(x, y) || !this._isVisible(camera, x + 0.5, 0, y + 0.5, 1)) continue;
          for (const obj of this.getCellObjects(x, y)) this._addCellObject(camera, obj);
        }
      }
    }

    this._addIndependentObjects(camera, independentObjects, 2);

    // De lejos a cerca, para que las transparencias se mezclen bien
    const billboards = this._visibleBillboards;
    billboards.sort(byDepthFarFirst);
    for (const obj of billboards) {
      const tile = this.isRotatableBillboard(obj.tile)
        ? this.getRotatedBillboardSprite(obj.tile, camera.angle, obj.x, obj.z, obj.orientation)
        : obj.tile;
      this.billboardInstances.push5(obj.x, obj.y, obj.z, obj.scale, tile);
    }
    return visibleChunks;
  }

  // Un objeto de getCellObjects (x, z en el mapa e y la altura). Las rampas van en el terreno
  _addCellObject(camera, obj) {
    if (obj.type === "model3d") this._addModel(camera, obj, false);
    else if (obj.type === "billboard") {
      this._addBillboard(camera, obj.x, obj.y, obj.z, obj.scale, obj.tile, null);
    } else if (obj.type === "block") {
      this._addBlock(camera, obj.x, obj.y, obj.z, obj.height, obj.tile);
    }
  }

  // Objetos independientes: en ellos (x, y) es el mapa y z la altura.
  // Admite listas dentro de listas, hasta depth niveles (como flat(2))
  _addIndependentObjects(camera, list, depth) {
    for (const obj of list) {
      if (Array.isArray(obj)) {
        if (depth > 0) this._addIndependentObjects(camera, obj, depth - 1);
        continue;
      }
      const tile = obj.tile;
      if (this.isBillboard(tile)) {
        const scale = obj.scale ?? (this.billboard_scales[tile] || 1.0);
        this._addBillboard(camera, obj.x, obj.z, obj.y, scale, tile, obj.orientation ?? null);
      } else if (this.isBlock(tile)) {
        this._addBlock(camera, obj.x, obj.z, obj.y, this.tile_heights[tile] || 1.0, tile);
      } else if (obj.type === "model3d") {
        this._addIndependentModel(camera, obj);
      }
    }
  }

  _addBlock(camera, x, y, z, height, tile) {
    if (!this._isVisible(camera, x, y + height / 2, z, height + 1)) return;
    this.blockInstances.push5(x, y, z, height, tile);
  }

  // Los billboards visibles se guardan en objetos reutilizados para ordenarlos
  _addBillboard(camera, x, y, z, scale, tile, orientation) {
    // radio: el sprite mide 2 x 2 por su escala
    if (!this._isVisible(camera, x, y + scale, z, scale * 1.5)) return;
    let record = this._billboardPool[this._billboardPoolUsed];
    if (!record) record = this._billboardPool[this._billboardPoolUsed] = {};
    this._billboardPoolUsed++;
    record.x = x;
    record.y = y;
    record.z = z;
    record.scale = scale;
    record.tile = tile;
    record.orientation = orientation;
    record.depth = this._getDepth(camera, x, y, z);
    this._visibleBillboards.push(record);
  }

  // Sus datos solo se recalculan cuando cambia la posición, el giro o la escala
  _addIndependentModel(camera, obj) {
    const model = this.models3D.get(obj.modelName);
    if (!model) return;
    const rotation = obj.rotation || NO_ROTATION;
    const scale = obj.scale || 1.0;
    let cached = this._modelCache.get(obj);
    if (
      !cached || cached.model !== model ||
      cached.x !== obj.x || cached.y !== obj.y || cached.z !== obj.z || cached.scale !== scale ||
      cached.rx !== rotation.x || cached.ry !== rotation.y || cached.rz !== rotation.z ||
      cached.tile !== obj.tile || cached.tileRepeat !== obj.tileRepeat ||
      cached.tileScale !== obj.tileScale
    ) {
      cached = {
        model, x: obj.x, y: obj.y, z: obj.z, scale,
        rx: rotation.x, ry: rotation.y, rz: rotation.z,
        tile: obj.tile, tileRepeat: obj.tileRepeat, tileScale: obj.tileScale,
        data: this._getModelData(model, {
          x: obj.x, y: obj.z, z: obj.y, scale, rotation,
          tile: obj.tile, tileRepeat: obj.tileRepeat, tileScale: obj.tileScale,
        }),
      };
      this._modelCache.set(obj, cached);
    }
    this._pushModel(camera, cached.data);
  }

  _getMaxHeight() {
    if (this._maxHeightSource !== this.heightMap) {
      this._maxHeightSource = this.heightMap;
      this._maxHeight = 1;
      for (const h of this.heightMap || []) if (h > this._maxHeight) this._maxHeight = h;
      for (const h of Object.values(this.tile_heights)) this._maxHeight = Math.max(this._maxHeight, h);
    }
    return this._maxHeight;
  }

  _addModel(camera, obj, isStatic) {
    const model = this.models3D.get(obj.modelName);
    if (!model) return;

    // Los modelos del mapa no se mueven: sus datos se calculan una sola vez
    let data = obj.modelData;
    if (!data || data.model !== model) {
      data = this._getModelData(model, obj);
      if (isStatic) obj.modelData = data;
    }
    this._pushModel(camera, data);
  }

  _pushModel(camera, data) {
    const center = data.center;
    if (!this._isVisible(camera, center[0], center[1], center[2], data.radius)) return;
    data.model.instances.push(data.instance);
  }

  _getModelData(model, obj) {
    const { scale } = obj;
    const r = this.getRotationMatrix(obj.rotation || { x: 0, y: 0, z: 0 });
    const apply = (v) => [0, 1, 2].map((i) => r[i] * v[0] + r[3 + i] * v[1] + r[6 + i] * v[2]);
    const c = apply(model.center);
    const center = [obj.x + c[0] * scale, obj.y + c[1] * scale, obj.z + c[2] * scale];

    return {
      model,
      center,
      radius: model.radius * scale,
      instance: [
        ...r, obj.x, obj.y, obj.z, scale,
        obj.tile, obj.tileRepeat ? 1 : 0, obj.tileScale ?? 1.0, model.useMaterials ? 1 : 0,
      ],
    };
  }

  // mat3 por columnas, con el mismo orden de giro de siempre: Y * X * Z
  getRotationMatrix({ x = 0, y = 0, z = 0 }) {
    const [cx, sx, cy, sy, cz, sz] = [
      Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z),
    ];
    const multiply = (a, b) => {
      const out = new Array(9);
      for (let c = 0; c < 3; c++)
        for (let r = 0; r < 3; r++)
          out[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
      return out;
    };
    const rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
    const ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
    const rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
    return multiply(multiply(ry, rx), rz);
  }

  // Activa un programa y le pasa los uniforms comunes que use
  _useWorldProgram({ program, uniforms: u }, camera) {
    const gl = this.gl;
    gl.useProgram(program);

    gl.uniform4f(u.u_camera, camera.x, camera.y, camera.z, camera.angle);
    if (u.u_viewProj) gl.uniformMatrix4fv(u.u_viewProj, false, this.view.matrix);

    gl.uniform1i(u.u_fogEnabled, this.FOG_ENABLED ? 1 : 0);
    gl.uniform1f(u.u_fogStart, this.FOG_START);
    gl.uniform1f(u.u_fogEnd, this.FOG_END);
    gl.uniform3fv(u.u_fogColor, this.FOG_COLOR);

    if (u.u_lightDir) {
      const [x, y, z] = this.lightDir;
      const len = Math.hypot(x, y, z) || 1;
      gl.uniform3f(u.u_lightDir, x / len, y / len, z / len);
      gl.uniform1i(u.u_illumination, this.ILLUMINATION ? 1 : 0);
      gl.uniform1f(u.u_ambient, this.AMBIENT_LIGHT);
      gl.uniform1f(u.u_diffuse, this.LIGHT_DIFFUSE);
    }
    if (u.u_tiles) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.spriteTexture);
      gl.uniform1i(u.u_tiles, 0);
    }
  }

  // Renderizar cielo
  renderSky() {
    const gl = this.gl;
    const { program, uniforms } = this.skyProgram;
    gl.useProgram(program);
    gl.bindVertexArray(this.quadVAO);
    gl.uniform3fv(uniforms.u_color1, this.color1);
    gl.uniform3fv(uniforms.u_color2, this.color2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  renderSkydome(camera) {
    const gl = this.gl;
    const { program, uniforms } = this.skydomeProgram;
    gl.useProgram(program);
    gl.uniform4f(uniforms.u_camera, camera.x, camera.y, camera.z, camera.angle);
    gl.uniform2f(uniforms.u_pitch, this.view.cosP, this.view.sinP);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.skydomeTexture);
    gl.uniform1i(uniforms.u_skydomeTexture, 0);

    gl.bindVertexArray(this.quadVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // Suelo y cielo (degradado si gradient, y skydome si está activado)
  renderGround(camera, ground = true, gradient = false) {
    const gl = this.gl;
    const { uniforms } = this.groundProgram;
    this._useWorldProgram(this.groundProgram, camera);
    gl.uniform1i(uniforms.u_groundEnabled, ground ? 1 : 0);
    gl.uniform1i(uniforms.u_gradientEnabled, gradient ? 1 : 0);
    gl.uniform1i(uniforms.u_skydomeEnabled, this.SKYDOME_ENABLED ? 1 : 0);
    gl.uniform3fv(uniforms.u_color1, this.color1);
    gl.uniform3fv(uniforms.u_color2, this.color2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.skydomeTexture);
    gl.uniform1i(uniforms.u_skydomeTexture, 3);
    gl.uniform2f(uniforms.u_pitch, this.view.cosP, this.view.sinP);
    gl.uniform1f(uniforms.u_time, this.time);
    gl.uniform1f(uniforms.u_waterSpeed, this.WATER_SPEED);
    gl.uniform1f(uniforms.u_waterWave, this.WATER_WAVE);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.tileMapTexture);
    gl.uniform1i(uniforms.u_tileMap, 1);

    gl.bindVertexArray(this.quadVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  _drawBlocks(camera, chunks) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2); // antes de crearla, para no pisar los tiles
    if (this._normalMapDirty) this._buildNormalMap();
    gl.bindTexture(gl.TEXTURE_2D, this.normalMapTexture);

    // El terreno ya está en coordenadas del mundo.
    // Sin caras traseras: los tiles con transparencias ya llevan las dos caras
    gl.vertexAttrib4f(Glitter7engine.ATTRIBS.a_instance, 0, 0, 0, 1);
    gl.enable(gl.CULL_FACE);
    for (const [program, part] of [[this.blockOpaqueProgram, "opaque"], [this.blockProgram, "alpha"]]) {
      this._useWorldProgram(program, camera);
      gl.uniform1i(program.uniforms.u_normalMap, 2);
      gl.uniform1i(program.uniforms.u_smoothNormals, 1);
      for (const chunk of chunks) {
        const mesh = chunk[part];
        if (!mesh) continue;
        gl.bindVertexArray(mesh.vao);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.vertexCount);
      }
    }
    // Los bloques sueltos pueden tener transparencias y se ven por dentro.
    // Tampoco siguen la forma del terreno: usan su propia normal
    gl.disable(gl.CULL_FACE);
    gl.uniform1i(this.blockProgram.uniforms.u_smoothNormals, 0);

    if (this.blockInstances.count > 0) {
      this.blockInstances.upload();
      gl.bindVertexArray(this.blockVAO);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, this.blockInstances.count);
    }
  }

  // Una sola llamada de dibujo por modelo, haya las copias que haya
  _drawModels(camera) {
    const gl = this.gl;
    this._useWorldProgram(this.modelProgram, camera);
    for (const model of this.models3D.values()) {
      if (model.instances.count === 0) continue;
      model.instances.upload();
      gl.bindVertexArray(model.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, model.vertexCount, model.instances.count);
    }
  }

  _drawBillboards(camera) {
    if (this.billboardInstances.count === 0) return;
    const gl = this.gl;
    this._useWorldProgram(this.billboardProgram, camera);
    gl.uniform2f(this.billboardProgram.uniforms.u_cameraRight, this.view.cosA, this.view.sinA);
    this.billboardInstances.upload();
    gl.bindVertexArray(this.billboardVAO);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.billboardInstances.count);
  }

  // ============================================
  // MÉTODOS DE UTILIDAD
  // ============================================

  toggleIllumination() {
    this.ILLUMINATION = !this.ILLUMINATION;
    return this.ILLUMINATION;
  }

  setIllumination(value) {
    this.ILLUMINATION = value;
  }

  setAmbientLight(value) {
    this.AMBIENT_LIGHT = value;
  }

  setLightDiffuse(value) {
    this.LIGHT_DIFFUSE = value;
  }

  setLightDirection(x, y, z) {
    this.lightDir = [x, y, z];
  }

  setRampEnabled(value) {
    this.RAMP_ENABLED = value; // render() reconstruye el terreno al detectarlo
  }

  setSkyColors(color1, color2) {
    this.color1 = this.normalizeColor(color1);
    this.color2 = this.normalizeColor(color2);
  }

  resize(width, height) {
    this.canvas.width = width * this.RENDER_SCALE;
    this.canvas.height = height * this.RENDER_SCALE;
    this.canvas.style.width = width + "px";
    this.canvas.style.height = height + "px";
  }

  enableSkydome(enabled) {
    this.SKYDOME_ENABLED = enabled;
  }

  // El cielo ya no tiene tamaño. Se conserva para no romper páginas antiguas
  setSkydomeRadius() {
  }

  toggleFog() {
    this.FOG_ENABLED = !this.FOG_ENABLED;
    return this.FOG_ENABLED;
  }

  setFogEnabled(value) {
    this.FOG_ENABLED = value;
  }

  setFogStart(value) {
    this.FOG_START = value;
  }

  setFogEnd(value) {
    this.FOG_END = value;
  }

  setFogColor(r, g, b) {
    this.FOG_COLOR = [r, g, b];
  }

  setFogRange(start, end) {
    this.FOG_START = start;
    this.FOG_END = end;
  }

  setWaterTiles(tiles) {
    this.water_tiles = tiles;
    this.water_tiles_set = new Set(tiles);
    // Los tiles de agua van escritos dentro del shader del suelo
    this.gl.deleteProgram(this.groundProgram.program);
    this.groundProgram = this.createProgram(this.getGroundVS(), this.getGroundFS());
  }

  setWaterAnimation(speed, wave) {
    this.WATER_SPEED = speed;
    this.WATER_WAVE = wave;
  }

  isWaterTile(tile) {
    return this.water_tiles_set.has(tile);
  }

  // options.materials: usar los colores del .mtl en lugar del spritesheet
  async loadModel(name, objUrl, options = {}) {
    const gl = this.gl;
    const { ATTRIBS } = Glitter7engine;
    try {
      const objData = await OBJLoader.load(objUrl);
      let materials = null;
      if (options.materials) {
        if (!objData.materialFile) throw new Error("el .obj no indica ningún .mtl");
        const folder = objUrl.slice(0, objUrl.lastIndexOf("/") + 1);
        materials = await OBJLoader.loadMaterials(folder + objData.materialFile);
      }
      const vertexArray = OBJLoader.toVertexArray(objData, materials);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertexArray, gl.STATIC_DRAW);

      const instances = new InstanceBuffer(gl, MODEL_STRIDE);
      const vao = this._createVAO([
        {
          buffer,
          stride: MODEL_VERTEX_STRIDE,
          attribs: [
            [ATTRIBS.a_position, 3],
            [ATTRIBS.a_texCoord, 2],
            [ATTRIBS.a_normal, 3],
            [ATTRIBS.a_color, 3],
          ],
        },
        {
          buffer: instances.buffer,
          stride: MODEL_STRIDE,
          instanced: true,
          attribs: [[ATTRIBS.a_rotation, 9], [ATTRIBS.a_instance, 4], [ATTRIBS.a_options, 4]],
        },
      ]);

      const model = {
        name,
        vertexCount: vertexArray.length / MODEL_VERTEX_STRIDE,
        buffer,
        vao,
        instances,
        useMaterials: materials !== null,
        ...this._getModelBounds(vertexArray),
      };
      this.models3D.set(name, model);
      return model;
    } catch (error) {
      console.error(`Error cargando modelo ${name}:`, error);
      throw error;
    }
  }

  _getModelBounds(vertexArray) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertexArray.length; i += MODEL_VERTEX_STRIDE) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], vertexArray[i + k]);
        max[k] = Math.max(max[k], vertexArray[i + k]);
      }
    }
    return {
      center: min.map((v, k) => (v + max[k]) / 2),
      radius: Math.hypot(...min.map((v, k) => (max[k] - v) / 2)),
    };
  }

  createModelInstance(modelName, x, y, z, options = {}) {

    return {
      type: "model3d",
      modelName,
      x,
      y,
      z,
      scale: options.scale || 1.0,
      rotation: options.rotation || { x: 0, y: 0, z: 0 },
      tile: options.tile || 1,
      customHeight: options.height || null,
    tileRepeat: options.tileRepeat ?? false,  // 
    tileScale:  options.tileScale  ?? 1.0,   //     
    };
  }

  //metodo auxiliar para pasar de rgb a 0/1
  normalizeColor(c) {
    return c[0] > 1 || c[1] > 1 || c[2] > 1
      ? [c[0] / 255, c[1] / 255, c[2] / 255]
      : c;
  }
}

//parser obj
class OBJLoader {
  static async fetchText(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: error ${response.status}`);
    return response.text();
  }

  static async load(url) {
    return this.parse(await this.fetchText(url));
  }

  // Colores difusos de un .mtl: { nombre: [r, g, b] }
  static async loadMaterials(url) {
    const colors = {};
    let current = null;
    for (const line of (await this.fetchText(url)).split("\n")) {
      const [type, ...rest] = line.trim().split(/\s+/);
      if (type === "newmtl") current = rest.join(" ");
      else if (type === "Kd" && current !== null) colors[current] = rest.slice(0, 3).map(Number);
    }
    return colors;
  }

  static simplify(objData, targetReduction = 0.5) {
    // targetReduction: 0.5 = reducir a 50%, 0.1 = reducir a 10%

    console.log(
      `Simplificando modelo: ${objData.faces.length} caras originales`
    );

    const newFaces = [];
    const step = Math.max(1, Math.floor(1 / targetReduction));

    // Tomar 1 de cada N caras
    for (let i = 0; i < objData.faces.length; i += step) {
      newFaces.push(objData.faces[i]);
    }

    console.log(
      `Simplificado a: ${newFaces.length} caras (${(
        (newFaces.length / objData.faces.length) *
        100
      ).toFixed(1)}%)`
    );

    return {
      vertices: objData.vertices,
      texCoords: objData.texCoords,
      normals: objData.normals,
      faces: newFaces,
    };
  }

  static parse(objText) {
    const vertices = [];
    const texCoords = [];
    const normals = [];
    const faces = [];
    let material = null;
    let materialFile = null;

    // Los índices empiezan en 1; los negativos cuentan desde el final
    const toIndex = (text, count) => {
      if (!text) return null;
      const n = parseInt(text);
      return n < 0 ? count + n : n - 1;
    };

    for (const line of objText.split("\n")) {
      const parts = line.trim().split(/\s+/);
      const type = parts[0];

      if (type === "v") {
        vertices.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (type === "vt") {
        texCoords.push(parseFloat(parts[1]), parseFloat(parts[2]));
      } else if (type === "vn") {
        normals.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (type === "usemtl") {
        material = parts.slice(1).join(" ");
      } else if (type === "mtllib") {
        materialFile = parts.slice(1).join(" ");
      } else if (type === "f") {
        const face = parts.slice(1).map((part) => {
          const [v, vt, vn] = part.split("/");
          return {
            v: toIndex(v, vertices.length / 3),
            vt: toIndex(vt, texCoords.length / 2),
            vn: toIndex(vn, normals.length / 3),
          };
        });
        face.material = material;
        faces.push(face);
      }
    }

    return { vertices, texCoords, normals, faces, materialFile };
  }

  // 11 floats por vértice: posición (3), UV (2), normal (3), color (3)
  static toVertexArray({ vertices, texCoords, normals, faces }, materials = null) {
    const vertexData = [];

    for (const face of faces) {
      const color = (materials && materials[face.material]) || [1, 1, 1];
      let flatNormal = null; // solo si el archivo no trae normales

      // Caras de cualquier número de lados, en abanico desde el primer vértice
      for (let i = 1; i + 1 < face.length; i++) {
        for (const { v, vt, vn } of [face[0], face[i], face[i + 1]]) {
          vertexData.push(vertices[v * 3], vertices[v * 3 + 1], vertices[v * 3 + 2]);
          if (vt !== null) vertexData.push(texCoords[vt * 2], texCoords[vt * 2 + 1]);
          else vertexData.push(0, 0);
          if (vn !== null) {
            vertexData.push(normals[vn * 3], normals[vn * 3 + 1], normals[vn * 3 + 2]);
          } else {
            flatNormal = flatNormal || this.getFaceNormal(face, vertices);
            vertexData.push(...flatNormal);
          }
          vertexData.push(...color);
        }
      }
    }

    return new Float32Array(vertexData);
  }

  // Normal de una cara de cualquier número de lados (método de Newell)
  static getFaceNormal(face, vertices) {
    const n = [0, 0, 0];
    face.forEach(({ v }, i) => {
      const a = v * 3;
      const b = face[(i + 1) % face.length].v * 3;
      for (let k = 0; k < 3; k++) {
        const [p, q] = [(k + 1) % 3, (k + 2) % 3];
        n[k] += (vertices[a + p] - vertices[b + p]) * (vertices[a + q] + vertices[b + q]);
      }
    });
    const len = Math.hypot(...n);
    return len > 0 ? n.map((v) => v / len) : [0, 1, 0];
  }
}
