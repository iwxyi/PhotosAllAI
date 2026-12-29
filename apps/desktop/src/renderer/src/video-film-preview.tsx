import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import type { VideoFilmLut } from '@photoallisai/contracts';

const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D frame;
uniform highp sampler3D lut;
uniform float side;
in vec2 uv;
out vec4 pixel;
void main() {
  vec3 rgb = texture(frame, uv).rgb;
  pixel = vec4(texture(lut, (rgb * (side - 1.0) + 0.5) / side).rgb, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('无法启动视频胶片预览。');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  throw new Error('无法编译视频胶片预览。');
}

function previewProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) throw new Error('无法启动视频胶片预览。');
  const shaders: WebGLShader[] = [];
  try {
    shaders.push(compile(gl, gl.VERTEX_SHADER, vertex));
    shaders.push(compile(gl, gl.FRAGMENT_SHADER, fragment));
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('无法启动视频胶片预览。');
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

export function VideoFilmPreview({ videoRef, lut, style, onError }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  lut: VideoFilmLut;
  style: CSSProperties;
  onError: (message: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl) { onError('当前设备无法显示视频胶片预览。'); return; }

    let program: WebGLProgram;
    try { program = previewProgram(gl); }
    catch (error) { onError(String(error)); return; }
    const frame = gl.createTexture();
    const table = gl.createTexture();
    const { size, rgb } = lut;
    const rgba = new Float32Array(size ** 3 * 4);
    for (let i = 0; i < size ** 3; i++) {
      for (let channel = 0; channel < 3; channel++) rgba[i * 4 + channel] = rgb[i * 3 + channel]! / 65535;
      rgba[i * 4 + 3] = 1;
    }
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, table);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, rgba);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, 'frame'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'lut'), 1);
    gl.uniform1f(gl.getUniformLocation(program, 'side'), size);

    let callback: number | undefined;
    let failed = false;
    const fail = () => {
      failed = true;
      canvas.style.visibility = 'hidden';
      onError('无法显示视频胶片预览。');
    };
    const draw = () => {
      if (failed || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      const scale = Math.min(1280 / video.videoWidth, 720 / video.videoHeight, 1);
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (canvas.style.visibility !== 'visible' && gl.getError() !== gl.NO_ERROR) { fail(); return; }
        canvas.style.visibility = 'visible';
      } catch { fail(); }
    };
    const drawFrame = () => {
      draw();
      if (!failed) callback = video.requestVideoFrameCallback(drawFrame);
    };
    canvas.addEventListener('webglcontextlost', fail);
    video.addEventListener('loadeddata', draw);
    video.addEventListener('seeked', draw);
    drawFrame();
    return () => {
      if (callback !== undefined) video.cancelVideoFrameCallback(callback);
      canvas.style.visibility = 'hidden';
      canvas.removeEventListener('webglcontextlost', fail);
      video.removeEventListener('loadeddata', draw);
      video.removeEventListener('seeked', draw);
      gl.deleteTexture(frame);
      gl.deleteTexture(table);
      gl.deleteProgram(program);
    };
  }, [videoRef, lut, onError]);
  return <canvas ref={canvasRef} className="video-editor-film-preview" aria-hidden="true" style={style} />;
}
