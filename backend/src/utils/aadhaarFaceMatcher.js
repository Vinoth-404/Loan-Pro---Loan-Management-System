const path = require('path');
const sharp = require('sharp');
const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
const wasmBackend = require('@tensorflow/tfjs-backend-wasm');

let initModelsPromise = null;

async function ensureFaceModelsLoaded() {
  if (!initModelsPromise) {
    initModelsPromise = (async () => {
      const wasmDir = path.dirname(
        require.resolve('@tensorflow/tfjs-backend-wasm/package.json')
      );
      wasmBackend.setWasmPaths(`${wasmDir}/dist/`);
      await faceapi.tf.setBackend('wasm');
      await faceapi.tf.ready();

      const faceApiDir = path.dirname(
        require.resolve('@vladmandic/face-api/package.json')
      );
      const modelDir = path.join(faceApiDir, 'model');
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromDisk(modelDir),
        faceapi.nets.faceLandmark68Net.loadFromDisk(modelDir),
        faceapi.nets.faceRecognitionNet.loadFromDisk(modelDir),
      ]);
      return faceapi;
    })().catch((err) => {
      initModelsPromise = null;
      throw err;
    });
  }
  return initModelsPromise;
}

async function computeImageClarityMetrics(imageBuffer) {
  const { data, info } = await sharp(imageBuffer)
    .rotate()
    .greyscale()
    .resize({ width: 96, height: 96, fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const n = info.width * info.height;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += data[i];
  const mean = sum / n;

  let varSum = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = data[i] - mean;
    varSum += diff * diff;
  }
  const stdDev = Math.sqrt(varSum / n);

  // Discrete Laplacian energy to detect blurred/blank uploads
  let edgeEnergy = 0;
  let count = 0;
  const w = info.width;
  const h = info.height;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const idx = y * w + x;
      const lap =
        4 * data[idx] -
        data[idx - 1] -
        data[idx + 1] -
        data[idx - w] -
        data[idx + w];
      edgeEnergy += Math.abs(lap);
      count += 1;
    }
  }
  const avgEdge = count ? edgeEnergy / count : 0;

  return { stdDev, avgEdge };
}

async function extractFaceDescriptor(imageBuffer, { allowMultipleTakeLargest = false } = {}) {
  const meta = await sharp(imageBuffer).rotate().metadata();
  if (!meta.width || !meta.height || meta.width < 48 || meta.height < 48) {
    return {
      ok: false,
      status: 'Unclear Photo',
      message: 'Photo resolution is too low for automated matching.',
    };
  }

  const clarity = await computeImageClarityMetrics(imageBuffer);
  if (clarity.stdDev < 10 || clarity.avgEdge < 2.0) {
    return {
      ok: false,
      status: 'Unclear Photo',
      message: 'Photo appears blurry, blank, or unclear.',
    };
  }

  const api = await ensureFaceModelsLoaded();
  let pipeline = sharp(imageBuffer).rotate();
  if (meta.width < 220 || meta.height < 220) {
    pipeline = pipeline.resize({
      width: Math.max(meta.width * 2, 220),
      withoutEnlargement: false,
    });
  }
  const { data, info } = await pipeline
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const tensor = api.tf.tensor3d(
    new Uint8Array(data),
    [info.height, info.width, 3],
    'int32'
  );

  let detections = [];
  try {
    detections = await api
      .detectAllFaces(
        tensor,
        new api.SsdMobilenetv1Options({ minConfidence: 0.3 })
      )
      .withFaceLandmarks()
      .withFaceDescriptors();
  } finally {
    tensor.dispose();
  }

  if (!detections || detections.length === 0) {
    return {
      ok: false,
      status: 'Face Not Detected',
      message: 'No clear human face could be detected in the photograph.',
    };
  }

  if (detections.length > 1 && !allowMultipleTakeLargest) {
    return {
      ok: false,
      status: 'Unclear Photo',
      message: 'Multiple faces detected in customer photo. Manual review required.',
    };
  }

  // Pick detection with highest score / largest box area
  const best = [...detections].sort(
    (a, b) =>
      b.detection.score * b.detection.box.area -
      a.detection.score * a.detection.box.area
  )[0];

  if ((best.detection?.score || 0) < 0.35) {
    return {
      ok: false,
      status: 'Unclear Photo',
      message: 'Face clarity confidence is too low for automated matching.',
    };
  }

  return {
    ok: true,
    descriptor: best.descriptor,
    detectionScore: best.detection.score,
  };
}

async function matchAadhaarAndCustomerPhotos(
  aadhaarPhotoBuffer,
  customerPhotoBuffer,
  { matchThreshold = 0.55, uncertainLow = 0.42 } = {}
) {
  if (!aadhaarPhotoBuffer || !aadhaarPhotoBuffer.length) {
    return {
      status: 'No Aadhaar Photo',
      confidence: null,
      thresholdUsed: matchThreshold,
      message: 'Verified Aadhaar photograph unavailable for automatic comparison.',
    };
  }

  if (!customerPhotoBuffer || !customerPhotoBuffer.length) {
    return {
      status: 'Unclear Photo',
      confidence: null,
      thresholdUsed: matchThreshold,
      message: 'Customer photo file is missing or empty.',
    };
  }

  const [aadhaarFace, customerFace] = await Promise.all([
    extractFaceDescriptor(aadhaarPhotoBuffer, {
      allowMultipleTakeLargest: true,
    }),
    extractFaceDescriptor(customerPhotoBuffer, {
      allowMultipleTakeLargest: false,
    }),
  ]);

  if (!aadhaarFace.ok) {
    return {
      status: aadhaarFace.status,
      confidence: null,
      thresholdUsed: matchThreshold,
      message: `Aadhaar photo issue: ${aadhaarFace.message}`,
    };
  }

  if (!customerFace.ok) {
    return {
      status: customerFace.status,
      confidence: null,
      thresholdUsed: matchThreshold,
      message: `Customer photo issue: ${customerFace.message}`,
    };
  }

  const api = await ensureFaceModelsLoaded();
  const distance = api.euclideanDistance(
    aadhaarFace.descriptor,
    customerFace.descriptor
  );
  const confidence = Number(Math.max(0, Math.min(1, 1 - distance)).toFixed(4));

  if (confidence >= matchThreshold) {
    return {
      status: 'Matched',
      confidence,
      thresholdUsed: matchThreshold,
      message: 'Face photograph matches verified Aadhaar photograph.',
    };
  }

  if (confidence >= uncertainLow) {
    return {
      status: 'Uncertain',
      confidence,
      thresholdUsed: matchThreshold,
      message: 'Photo match confidence is uncertain; sent for Manual Review.',
    };
  }

  return {
    status: 'Mismatch',
    confidence,
    thresholdUsed: matchThreshold,
    message: 'Customer photograph does not match verified Aadhaar photograph.',
  };
}

module.exports = {
  matchAadhaarAndCustomerPhotos,
  extractFaceDescriptor,
};
