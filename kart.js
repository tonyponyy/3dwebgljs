// ======================================================
// kart.js – Kart arcade sobre el terreno de Glitter7engine
// ======================================================
// Usa engine.getSurfaceHeight, así que sube rampas, salta desde ellas
// y choca con los muros tal y como se dibujan.
// Unidades: casillas y segundos.

const KART_CONFIG = {
  // Motor
  MAX_SPEED: 13,
  MAX_SPEED_TURBO: 20,
  MAX_REVERSE: 5,
  ACCELERATION: 11,
  BRAKE: 26,
  ROLL: 5,              // Frenada al soltar el acelerador
  SLOPE_PULL: 5,        // Cuánto frenan las cuestas (y aceleran las bajadas)
  SHALLOW_SPEED: 5,     // Velocidad máxima en la orilla

  // Dirección
  STEER: 2.1,           // Radianes por segundo
  STEER_RESPONSE: 9,
  GRIP: 7,              // Agarre lateral: más bajo = más derrape
  GRIP_TURBO: 3.5,

  // Vertical
  GRAVITY: 25,
  JUMP: 8,              // Salta algo más de 1 de alto
  MAX_LAUNCH: 7,        // Impulso máximo al salir de una rampa

  // Choques
  RADIUS: 0.4,
  STEP: 0.6,            // Desnivel que sube sin saltar
  OBSTACLE_RADIUS: 0.3,
  OBSTACLE_HEIGHT: 1.2,

  // Cámara
  CAMERA_DISTANCE: 4.5,
  CAMERA_HEIGHT: 2,
};

class Kart {
  /**
   * options:
   *   tiles:        { straight, left, right } sprites del kart
   *   scale:        escala del sprite
   *   solidTiles:   tiles contra los que choca (árboles, personajes...)
   *   deepTiles:    tiles de agua profunda: vuelve al último sitio seguro
   *   shallowTiles: tiles de orilla: va más lento
   */
  constructor(engine, x, y, angle, options) {
    this.engine = engine;
    this.tiles = options.tiles;
    this.solidTiles = new Set(options.solidTiles);
    this.deepTiles = new Set(options.deepTiles);
    this.shallowTiles = new Set(options.shallowTiles);
    this.start = { x, y, angle };
    this.object = { tile: this.tiles.straight, x, y, z: 0, scale: options.scale || 1 };
    this.reset();
  }

  reset(place = this.start) {
    this.x = place.x;
    this.y = place.y;
    this.z = this.engine.getSurfaceHeight(place.x, place.y);
    this.angle = place.angle;
    this.vx = this.vy = this.vz = 0;
    this.speed = 0;
    this.steer = 0;
    this.grounded = true;
    this.slope = 0;
    this.safe = { x: this.x, y: this.y, angle: this.angle };
    this.safeTime = 0;
    this.cameraReady = false;
    this._updateObject();
  }

  _tileAt(x, y) {
    const { engine } = this;
    const mapX = Math.floor(x);
    const mapY = Math.floor(y);
    if (!engine.isInsideMap(mapX, mapY)) return engine.OUT_LIMIT_TILE;
    return engine.tileMap[mapY * engine.MAP_WIDTH + mapX];
  }

  // input: { up, down, left, right, jump, turbo }
  update(input, dt) {
    // Pasos cortos: a toda velocidad no atraviesa muros
    const steps = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < steps; i++) this._step(input, dt / steps);
    this._updateObject();
  }

  _step(input, dt) {
    const C = KART_CONFIG;
    const approach = (value, target, amount) =>
      value < target ? Math.min(value + amount, target) : Math.max(value - amount, target);

    // Velocidad separada en avance y deslizamiento lateral
    let forwardX = -Math.sin(this.angle);
    let forwardY = Math.cos(this.angle);
    let speed = this.vx * forwardX + this.vy * forwardY;

    // Girar a la derecha resta ángulo, porque el motor refleja el mapa en X
    const steerTarget = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    this.steer += (steerTarget - this.steer) * Math.min(1, C.STEER_RESPONSE * dt);
    const steerPower = Math.max(-1, Math.min(1, speed / 4));
    this.angle += this.steer * steerPower * C.STEER * (this.grounded ? 1 : 0.5) * dt;

    forwardX = -Math.sin(this.angle);
    forwardY = Math.cos(this.angle);
    const rightX = Math.cos(this.angle);
    const rightY = Math.sin(this.angle);
    speed = this.vx * forwardX + this.vy * forwardY;
    let side = this.vx * rightX + this.vy * rightY;

    if (this.grounded) {
      let max = input.turbo ? C.MAX_SPEED_TURBO : C.MAX_SPEED;
      if (this.z < 0.01 && this.shallowTiles.has(this._tileAt(this.x, this.y))) {
        max = C.SHALLOW_SPEED;
      }
      if (input.down) speed = approach(speed, -C.MAX_REVERSE, (speed > 0 ? C.BRAKE : C.ACCELERATION) * dt);
      else if (input.up && speed <= max) {
        speed = approach(speed, max, C.ACCELERATION * (input.turbo ? 1.8 : 1) * dt);
      } else speed = approach(speed, input.up ? max : 0, (speed > max ? C.BRAKE : C.ROLL) * dt);

      if (input.up || input.down || Math.abs(speed) > 0.5) speed -= this.slope * C.SLOPE_PULL * dt;
      side *= Math.exp(-(input.turbo ? C.GRIP_TURBO : C.GRIP) * dt);
    }
    this.vx = forwardX * speed + rightX * side;
    this.vy = forwardY * speed + rightY * side;

    if (input.jump && this.grounded) {
      this.vz = Math.max(this.vz, 0) + C.JUMP;
      this.grounded = false;
    }

    // Cada eje por separado, para deslizar a lo largo de los muros
    this._move(this.vx * dt, 0);
    this._move(0, this.vy * dt);
    this._hitObstacles();
    this._moveVertical(forwardX, forwardY, dt);

    this.speed = this.vx * forwardX + this.vy * forwardY;
    this._checkWater(dt);
  }

  _move(dx, dy) {
    if (!dx && !dy) return;
    const { RADIUS, STEP } = KART_CONFIG;
    const { engine } = this;
    const x = this.x + dx;
    const y = this.y + dy;
    const aheadX = Math.sign(dx) * RADIUS;
    const aheadY = Math.sign(dy) * RADIUS;
    const sideX = dy ? RADIUS * 0.7 : 0;
    const sideY = dx ? RADIUS * 0.7 : 0;
    for (const s of [-1, 0, 1]) {
      const px = aheadX + sideX * s;
      const py = aheadY + sideY * s;
      const height = engine.getSurfaceHeight(x + px, y + py);
      // Solo frena si el muro sube en esa dirección, para poder separarse de él
      if (height > this.z + STEP && height > engine.getSurfaceHeight(this.x, this.y) + STEP) {
        if (dx) this.vx *= -0.25;
        else this.vy *= -0.25;
        return;
      }
    }
    this.x = x;
    this.y = y;
  }

  _hitObstacles() {
    const { RADIUS, OBSTACLE_RADIUS, OBSTACLE_HEIGHT } = KART_CONFIG;
    const reach = RADIUS + OBSTACLE_RADIUS;
    for (let cy = Math.floor(this.y - reach); cy <= Math.floor(this.y + reach); cy++) {
      for (let cx = Math.floor(this.x - reach); cx <= Math.floor(this.x + reach); cx++) {
        if (!this.solidTiles.has(this._tileAt(cx, cy))) continue;
        const base = this.engine.getSurfaceHeight(cx + 0.5, cy + 0.5);
        if (this.z > base + OBSTACLE_HEIGHT || this.z < base - 1) continue;
        const dx = this.x - (cx + 0.5);
        const dy = this.y - (cy + 0.5);
        const distance = Math.hypot(dx, dy) || 0.001;
        if (distance >= reach) continue;
        const nx = dx / distance;
        const ny = dy / distance;
        this._move(nx * (reach - distance), 0);
        this._move(0, ny * (reach - distance));
        const hit = this.vx * nx + this.vy * ny;
        if (hit < 0) {
          this.vx -= nx * hit * 1.3;
          this.vy -= ny * hit * 1.3;
        }
      }
    }
  }

  _moveVertical(forwardX, forwardY, dt) {
    const C = KART_CONFIG;
    const ground = this.engine.getSurfaceHeight(this.x, this.y);
    const moved = Math.hypot(this.vx, this.vy) * dt;

    if (this.grounded) {
      const climb = ground - this.z;
      // Cuesta abajo se queda pegado; si el suelo desaparece o se acaba
      // una subida, sale volando con el impulso que llevaba
      const follows = climb >= -(moved * 1.5 + 0.001) && !(this.vz > 2 && climb < this.vz * dt * 0.5);
      if (follows) {
        this.z = ground;
        this.vz = Math.max(0, Math.min(climb / dt, moved / dt, C.MAX_LAUNCH));
        const ahead = this.engine.getSurfaceHeight(this.x + forwardX * 0.1, this.y + forwardY * 0.1);
        this.slope = Math.max(-1, Math.min(1, (ahead - ground) / 0.1));
        return;
      }
      this.grounded = false;
      this.slope = 0;
    }

    this.vz -= C.GRAVITY * dt;
    this.z += this.vz * dt;
    if (this.z <= ground) {
      this.z = ground;
      this.vz = 0;
      this.grounded = true;
    }
  }

  _checkWater(dt) {
    if (!this.grounded) return;
    const tile = this._tileAt(this.x, this.y);
    if (this.z < 0.01 && this.deepTiles.has(tile)) {
      this.reset(this.safe);
      return;
    }
    // Guarda de vez en cuando un sitio seco al que volver
    this.safeTime += dt;
    if (this.safeTime > 0.5 && !this.shallowTiles.has(tile)) {
      this.safeTime = 0;
      this.safe = { x: this.x, y: this.y, angle: this.angle };
    }
  }

  _updateObject() {
    const { object, tiles } = this;
    object.x = this.x;
    object.y = this.y;
    object.z = this.z;
    const turning = Math.abs(this.speed) > 1 ? this.steer : 0;
    object.tile = turning > 0.45 ? tiles.left : turning < -0.45 ? tiles.right : tiles.straight;
  }

  // Cámara detrás del kart, sin meterse en los muros
  updateCamera(camera, dt) {
    const { CAMERA_DISTANCE, CAMERA_HEIGHT } = KART_CONFIG;
    const { engine } = this;
    const follow = (rate) => (this.cameraReady ? 1 - Math.exp(-rate * dt) : 1);

    camera.angle += (this.angle - camera.angle) * follow(7);
    const backX = Math.sin(camera.angle);
    const backY = -Math.cos(camera.angle);

    // Si detrás hay una cuesta, la cámara sube; si hay un muro, se acerca
    let top = this.z + CAMERA_HEIGHT;
    let distance = CAMERA_DISTANCE;
    for (let d = 0.5; d <= CAMERA_DISTANCE; d += 0.25) {
      const height = engine.getSurfaceHeight(this.x + backX * d, this.y + backY * d);
      if (height - this.z > d + 0.3) {
        distance = Math.max(0.8, d - 0.5);
        break;
      }
      // Lo justo para ver el kart por encima de ese punto
      const base = this.z + 0.2;
      top = Math.max(top, height + 0.6, base + ((height + 0.1 - base) * CAMERA_DISTANCE) / d);
    }
    // Se acerca al momento para no atravesar el muro y se aleja poco a poco
    const current = this.cameraReady ? this.cameraDistance : distance;
    this.cameraDistance = distance < current ? distance : current + (distance - current) * follow(3);

    camera.x = this.x + backX * this.cameraDistance;
    camera.y = this.y + backY * this.cameraDistance;
    camera.z += (top - camera.z) * follow(8);
    camera.z = Math.max(camera.z, engine.getSurfaceHeight(camera.x, camera.y) + 0.3);
    // Cuanto más alta, más mira hacia abajo
    const raised = Math.max(0, camera.z - this.z - CAMERA_HEIGHT);
    camera.pitch = -Math.atan2(raised, this.cameraDistance) * 0.8;
    this.cameraReady = true;
  }
}
