import * as THREE from 'three';

// 自研高性能单 Pass 电影级后期着色器管线：
// 1. 电影暗部青绿调色 + 柔和伪辉光 (Halation/Bloom)
// 2. 实体靠近时的 RGB 色差撕裂与 1998 VHS 磁带信号故障横纹
// 3. 恐惧心跳暗角脉动 + 强光爆闪白化 + 轻微随身记录仪镜头畸变
export class HorrorPostFX {
  constructor(renderer) {
    this.renderer = renderer;
    const size = new THREE.Vector2();
    renderer.getDrawingBufferSize(size);

    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, size.x),
      Math.max(1, size.y),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
      }
    );

    this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();

    this.uniforms = {
      tDiffuse: { value: this.renderTarget.texture },
      uResolution: { value: new THREE.Vector2(Math.max(1, size.x), Math.max(1, size.y)) },
      uTime: { value: 0 },
      uFear: { value: 0 },        // 0..1 实体压迫与心跳强度
      uGlitch: { value: 0 },      // 0..1 信号撕裂与噪点干扰
      uFlash: { value: 0 },       // 0..1 强光爆闪致盲余辉
      uVhsMode: { value: 0.55 },  // 0: 写实电影胶片  1: 1998 记录仪 VHS 复古增强
      uAlert: { value: 0 },       // 0..1 血红应急警报调色
      uFade: { value: 0 },        // 0..1 过场黑屏/白屏淡出
      uFadeColor: { value: new THREE.Color(0x000000) },
    };

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        uniform float uTime;
        uniform float uFear;
        uniform float uGlitch;
        uniform float uFlash;
        uniform float uVhsMode;
        uniform float uAlert;
        uniform float uFade;
        uniform vec3 uFadeColor;
        varying vec2 vUv;

        float hash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        // 轻微镜头桶形畸变（增强 1998 便携摄像机真实感，幅度克制防眩晕）
        vec2 barrelDistort(vec2 uv, float amt) {
          vec2 cc = uv - 0.5;
          float dist2 = dot(cc, cc);
          return uv + cc * dist2 * amt;
        }

        // 电影级 ACES Filmic 色调映射（统一在后处理 Pass 中将 Linear HDR 压入自然动态范围）
        vec3 acesToneMap(vec3 x) {
          const float a = 2.51;
          const float b = 0.03;
          const float c = 2.43;
          const float d = 0.59;
          const float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        // 线性空间转 sRGB（解决 RenderTarget 离屏渲染发黑的核心环节）
        vec3 linearToSRGB(vec3 c) {
          return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
        }

        void main() {
          vec2 uv = barrelDistort(vUv, 0.038 * uVhsMode + uGlitch * 0.04);

          // 超出畸变边缘做暗边
          if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
          }

          // VHS 水平磁带跟踪抖动（平时干干净净如胶片，仅在实体逼近/受惊/信号受损时剧烈爆发！）
          float scanBand = sin(uv.y * 28.0 - uTime * 9.0) * sin(uv.y * 93.0 + uTime * 21.0);
          float glitchLine = step(0.95 - uGlitch * 0.28, hash(vec2(floor(uv.y * 140.0), floor(uTime * 18.0))));
          uv.x += (glitchLine * (hash(vec2(uv.y, uTime)) - 0.5) * 0.048 * uGlitch * 1.8);
          uv.x += scanBand * 0.0014 * uGlitch;

          // RGB 色差偏移（中心小、边缘大，恐惧与故障时扩大）
          vec2 fromCenter = uv - 0.5;
          float caStrength = 0.0010 + 0.0012 * uVhsMode + uFear * 0.0042 + uGlitch * 0.011;
          vec2 caOffset = fromCenter * caStrength * 2.2;

          float r = texture2D(tDiffuse, clamp(uv + caOffset, 0.001, 0.999)).r;
          float g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
          float b = texture2D(tDiffuse, clamp(uv - caOffset, 0.001, 0.999)).b;
          vec3 col = vec3(r, g, b);

          // 轻量 5-tap 亮部辉光 Halation（在线性空间提取高亮荧光灯、404红灯、安全出口绿牌光晕）
          vec2 px = 2.8 / uResolution;
          vec3 blur =
            texture2D(tDiffuse, clamp(uv + vec2(px.x, px.y), 0.0, 1.0)).rgb +
            texture2D(tDiffuse, clamp(uv + vec2(-px.x, px.y), 0.0, 1.0)).rgb +
            texture2D(tDiffuse, clamp(uv + vec2(px.x, -px.y), 0.0, 1.0)).rgb +
            texture2D(tDiffuse, clamp(uv + vec2(-px.x, -px.y), 0.0, 1.0)).rgb;
          blur *= 0.25;
          vec3 bloom = max(blur - vec3(0.45), vec3(0.0)) * 0.55;
          col += bloom;

          // 曝光 + ACES Filmic 色调映射 + 物理正确 sRGB 编码（深邃幽暗但不发灰）
          col *= 1.06;
          col = acesToneMap(col);
          col = linearToSRGB(col);

          // 电影写实调色：暗部微冷青绿，高光保留老旧暖白，兼顾清晰质感与阴冷恐怖
          vec3 shadows = vec3(0.90, 1.02, 0.98);
          vec3 highlights = vec3(1.04, 1.01, 0.95);
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col *= mix(shadows, highlights, smoothstep(0.06, 0.78, lum));
          col = mix(vec3(lum), col, 0.90);

          // 细密胶片颗粒 & 极柔和 VHS 扫描微纹
          float grain = (hash(uv * uResolution * 0.5 + fract(uTime * 37.0)) - 0.5);
          col += grain * (0.026 + 0.030 * uVhsMode + uFear * 0.042 + uGlitch * 0.13);

          float scanline = sin(uv.y * uResolution.y * 1.25) * 0.5 + 0.5;
          col *= 1.0 - (0.032 * uVhsMode + 0.045 * uGlitch) * scanline;

          // 动态暗角 + 恐惧心跳红血边缘脉动
          float dist = length(fromCenter * vec2(1.15, 1.0));
          float pulse = 0.5 + 0.5 * sin(uTime * (4.5 + uFear * 7.5));
          float vigRadius = 0.84 - uFear * 0.18;
          float vig = smoothstep(vigRadius, 0.28, dist);
          col *= mix(0.38, 1.0, vig);

          // 极度危险或红警时的视野边缘暗红压迫
          float redEdge = smoothstep(0.32, 0.86, dist) * (uFear * (0.34 + 0.22 * pulse) + uAlert * 0.18);
          col += vec3(0.45, 0.03, 0.02) * redEdge;

          // 手电强光爆闪白辉
          col = mix(col, vec3(1.0, 0.98, 0.94), clamp(uFlash, 0.0, 0.92));

          // 结局/重生过场淡入淡出
          col = mix(col, uFadeColor, clamp(uFade, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.quadScene.add(quad);
  }

  resize(width, height) {
    const dpr = this.renderer.getPixelRatio();
    const rw = Math.max(1, Math.floor(width * dpr));
    const rh = Math.max(1, Math.floor(height * dpr));
    this.renderTarget.setSize(rw, rh);
    this.uniforms.uResolution.value.set(rw, rh);
  }

  render(scene, camera, params) {
    this.uniforms.uTime.value = params.time;
    this.uniforms.uFear.value = params.fear;
    this.uniforms.uGlitch.value = params.glitch;
    this.uniforms.uFlash.value = params.flash;
    this.uniforms.uVhsMode.value = params.vhsMode;
    this.uniforms.uAlert.value = params.alert;
    this.uniforms.uFade.value = params.fade;
    if (params.fadeColor !== undefined) {
      this.uniforms.uFadeColor.value.setHex(params.fadeColor);
    }

    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.orthoCamera);
  }
}
