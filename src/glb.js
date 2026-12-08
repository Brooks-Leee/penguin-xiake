'use strict';
/* 企鹅侠客：glTF 2.0 二进制静态模型，供游戏的模型渲染通道使用。 */
const GLB = (() => {
  const components = {
    5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255],
    5122: [2, 'getInt16', 32767], 5123: [2, 'getUint16', 65535],
    5125: [4, 'getUint32'], 5126: [4, 'getFloat32'],
  };
  const sizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const white = [255, 255, 255, 255];
  const flatNormal = [128, 128, 255, 255];

  function parse(data) {
    const view = new DataView(data);
    if (data.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67 ||
        view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== data.byteLength) {
      throw new Error('需要有效的 GLB 2.0 文件');
    }
    let doc, binary;
    for (let offset = 12; offset < data.byteLength;) {
      if (offset + 8 > data.byteLength) throw new Error('GLB 数据块头不完整');
      const length = view.getUint32(offset, true);
      const type = view.getUint32(offset + 4, true);
      const start = offset + 8;
      if (start + length > data.byteLength) throw new Error('GLB 数据块不完整');
      if (type === 0x4e4f534a) doc = JSON.parse(new TextDecoder().decode(new Uint8Array(data, start, length)));
      if (type === 0x004e4942) binary = new Uint8Array(data, start, length);
      offset = start + length;
    }
    if (doc?.asset?.version !== '2.0' || !binary || doc.buffers?.length !== 1 || doc.buffers[0].uri ||
        doc.buffers[0].byteLength > binary.length) {
      throw new Error('GLB 必须包含内嵌的 glTF 2.0 网格数据');
    }
    if (doc.extensionsRequired?.length) {
      throw new Error('GLB 需要尚未支持的扩展：' + doc.extensionsRequired.join(', '));
    }
    return { doc, binary: binary.subarray(0, doc.buffers[0].byteLength) };
  }

  function bufferView(doc, binary, index) {
    const slice = doc.bufferViews?.[index];
    const start = slice?.byteOffset ?? 0;
    if (!slice || slice.buffer !== 0 || start < 0 || slice.byteLength < 0 || start + slice.byteLength > binary.length) {
      throw new Error('GLB 缓冲区引用无效');
    }
    return new DataView(binary.buffer, binary.byteOffset + start, slice.byteLength);
  }

  function accessor(doc, binary, index, type, indices = false) {
    const a = doc.accessors?.[index];
    const info = components[a?.componentType];
    if (!info || a.type !== type || a.sparse || !Number.isInteger(a.count) || a.count < 1 ||
        (indices && ![5121, 5123, 5125].includes(a.componentType))) {
      throw new Error('GLB 网格属性格式不受支持');
    }
    const view = bufferView(doc, binary, a.bufferView);
    const [bytes, read, range] = info;
    const width = sizes[type];
    const stride = doc.bufferViews[a.bufferView].byteStride ?? width * bytes;
    const offset = a.byteOffset ?? 0;
    if (stride < width * bytes || offset < 0 || offset + (a.count - 1) * stride + width * bytes > view.byteLength) {
      throw new Error('GLB 网格属性超出缓冲区');
    }
    const values = indices ? new (bytes === 4 ? Uint32Array : Uint16Array)(a.count) : new Float32Array(a.count * width);
    for (let i = 0; i < a.count; i++) {
      for (let component = 0; component < width; component++) {
        const value = view[read](offset + i * stride + component * bytes, true);
        values[i * width + component] = a.normalized && range ? Math.max(-1, value / range) : value;
      }
    }
    return values;
  }

  function localMatrix(node) {
    if (node.matrix) return new Float32Array(node.matrix);
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
    const matrix = new Float32Array([
      1 - 2 * (y*y + z*z), 2 * (x*y + z*w), 2 * (x*z - y*w), 0,
      2 * (x*y - z*w), 1 - 2 * (x*x + z*z), 2 * (y*z + x*w), 0,
      2 * (x*z + y*w), 2 * (y*z - x*w), 1 - 2 * (x*x + y*y), 0,
      ...(node.translation ?? [0, 0, 0]), 1,
    ]);
    return M4.scale(matrix, ...(node.scale ?? [1, 1, 1]));
  }

  function sceneMeshes(doc) {
    const draws = [];
    const parents = new Set();
    function visit(index, parent) {
      const node = doc.nodes?.[index];
      if (!node || parents.has(index)) throw new Error('GLB 场景节点引用无效');
      if (node.skin !== undefined) throw new Error('GLB 暂仅支持静态网格');
      const matrix = M4.mul(M4.create(), parent, localMatrix(node));
      if (node.mesh !== undefined) {
        const mesh = doc.meshes?.[node.mesh];
        if (!mesh) throw new Error('GLB 网格引用无效');
        draws.push({ mesh, matrix });
      }
      parents.add(index);
      for (const child of node.children ?? []) visit(child, matrix);
      parents.delete(index);
    }
    for (const index of doc.scenes?.[doc.scene ?? 0]?.nodes ?? []) visit(index, M4.create());
    if (!draws.length) throw new Error('GLB 场景中没有网格');
    return draws;
  }

  async function load(source) {
    let data;
    if (source instanceof Blob) {
      data = await source.arrayBuffer();
    } else if (source instanceof ArrayBuffer) {
      data = source;
    } else {
      const response = await fetch(source);
      if (!response.ok) throw new Error('GLB 下载失败（HTTP ' + response.status + '）');
      data = await response.arrayBuffer();
    }
    const { doc, binary } = parse(data);
    const gl = GLU.gl;
    const buffers = new Set(), vaos = new Set(), textures = new Set();
    const textureCache = new Map(), materialCache = new Map(), meshCache = new Map();
    function dispose() {
      for (const vao of vaos) gl.deleteVertexArray(vao);
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      for (const texture of textures) gl.deleteTexture(texture);
    }

    function uploadTexture(bitmap, pixel, sampler, srgb) {
      const texture = gl.createTexture();
      textures.add(texture);
      const previous = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      try {
        const format = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
        if (bitmap) {
          gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, 0, format, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixel));
        }
        const min = sampler.minFilter ?? gl.LINEAR_MIPMAP_LINEAR;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, sampler.magFilter ?? gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, sampler.wrapS ?? gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, sampler.wrapT ?? gl.REPEAT);
        if (min >= gl.NEAREST_MIPMAP_NEAREST && min <= gl.LINEAR_MIPMAP_LINEAR) gl.generateMipmap(gl.TEXTURE_2D);
      } finally {
        gl.bindTexture(gl.TEXTURE_2D, previous);
      }
      return texture;
    }

    async function texture(info, pixel, srgb) {
      if ((info?.texCoord ?? 0) !== 0 || info?.extensions?.KHR_texture_transform) {
        throw new Error('GLB 贴图目前只支持无变换的 TEXCOORD_0');
      }
      const key = info ? info.index + ':' + srgb : pixel;
      if (textureCache.has(key)) return textureCache.get(key);
      let result;
      if (info) {
        const tex = doc.textures?.[info.index];
        const source = doc.images?.[tex?.source];
        if (!source || !['image/png', 'image/jpeg'].includes(source.mimeType)) {
          throw new Error('GLB 贴图需要内嵌 PNG 或 JPEG');
        }
        const view = bufferView(doc, binary, source.bufferView);
        const blob = new Blob([view], { type: source.mimeType });
        const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        try {
          if (Math.max(bitmap.width, bitmap.height) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) {
            throw new Error('GLB 贴图尺寸超出当前设备限制');
          }
          result = uploadTexture(bitmap, null, doc.samplers?.[tex.sampler] ?? {}, srgb);
        } finally {
          bitmap.close();
        }
      } else {
        result = uploadTexture(null, pixel, { minFilter: gl.LINEAR }, srgb);
      }
      textureCache.set(key, result);
      return result;
    }

    async function material(index) {
      if (materialCache.has(index)) return materialCache.get(index);
      const m = doc.materials?.[index] ?? {};
      const pbr = m.pbrMetallicRoughness ?? {};
      const alphaMode = m.alphaMode ?? 'OPAQUE';
      if (!['OPAQUE', 'MASK'].includes(alphaMode)) throw new Error('GLB 暂不支持透明混合材质');
      const value = {
        color: await texture(pbr.baseColorTexture, white, true),
        normal: await texture(m.normalTexture, flatNormal, false),
        metalRough: await texture(pbr.metallicRoughnessTexture, white, false),
        tint: pbr.baseColorFactor ?? [1, 1, 1, 1],
        metal: pbr.metallicFactor ?? 1,
        roughness: pbr.roughnessFactor ?? 1,
        normalScale: m.normalTexture ? (m.normalTexture.scale ?? 1) : 0,
        alphaCutoff: alphaMode === 'MASK' ? (m.alphaCutoff ?? 0.5) : -1,
        doubleSided: !!m.doubleSided,
        uvNeeded: !!(pbr.baseColorTexture || m.normalTexture || pbr.metallicRoughnessTexture),
      };
      materialCache.set(index, value);
      return value;
    }

    async function buildMesh(mesh) {
      if (meshCache.has(mesh)) return meshCache.get(mesh);
      const result = [];
      for (const primitive of mesh.primitives) {
        if ((primitive.mode ?? 4) !== 4 || primitive.targets?.length) {
          throw new Error('GLB 暂仅支持静态三角网格');
        }
        const attrs = primitive.attributes;
        const pos = accessor(doc, binary, attrs.POSITION, 'VEC3');
        const nor = attrs.NORMAL === undefined ? new Float32Array(pos.length) : accessor(doc, binary, attrs.NORMAL, 'VEC3');
        const uv = attrs.TEXCOORD_0 === undefined ? null : accessor(doc, binary, attrs.TEXCOORD_0, 'VEC2');
        const idx = primitive.indices === undefined ? null : accessor(doc, binary, primitive.indices, 'SCALAR', true);
        const count = pos.length / 3;
        const mat = await material(primitive.material);
        if (nor.length !== pos.length || (uv ? uv.length !== count * 2 : mat.uvNeeded) ||
            (idx ? idx.length % 3 || idx.some(i => i >= count) : count % 3)) {
          throw new Error('GLB 三角网格属性不匹配');
        }
        const at = [
          { loc: 0, size: 3, data: pos },
          { loc: 1, size: 3, data: nor },
          { loc: 2, size: 2, data: uv ?? new Float32Array(count * 2) },
        ];
        const gpu = GLU.vao(at, idx);
        vaos.add(gpu.vao);
        for (const buffer of gpu.bufs) buffers.add(buffer);
        result.push({ gpu, indexed: !!idx, count: idx?.length ?? count, mat });
      }
      meshCache.set(mesh, result);
      return result;
    }

    try {
      const parts = [];
      for (const { mesh, matrix } of sceneMeshes(doc)) {
        for (const primitive of await buildMesh(mesh)) parts.push({ ...primitive, matrix });
      }
      return { parts, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  return { load };
})();
