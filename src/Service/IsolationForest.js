const DEFAULT_TREE_COUNT = 100;
const MAX_TREE_COUNT = 256;
const FOREST_FORMAT_VERSION = 1;

const createRandom = (seed) => {
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;

  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
};

const averagePathLength = (size) => {
  if (size <= 1) return 0;
  if (size === 2) return 1;

  let harmonic = 0;
  for (let value = 1; value < size; value += 1) {
    harmonic += 1 / value;
  }
  return 2 * harmonic - (2 * (size - 1)) / size;
};

const validateVectors = (vectors) => {
  if (!Array.isArray(vectors) || vectors.length < 2) {
    throw new TypeError("At least two feature vectors are required.");
  }
  const featureCount = vectors[0]?.length;
  if (!Number.isSafeInteger(featureCount) || featureCount < 1) {
    throw new TypeError("Feature vectors must contain numeric features.");
  }

  for (const vector of vectors) {
    if (
      !Array.isArray(vector) ||
      vector.length !== featureCount ||
      vector.some((value) => !Number.isFinite(value))
    ) {
      throw new TypeError("Feature vectors must have equal finite values.");
    }
  }
  return featureCount;
};

const buildTree = (vectors, depth, maximumDepth, random) => {
  if (vectors.length <= 1 || depth >= maximumDepth) {
    return { size: vectors.length };
  }

  const featureCount = vectors[0].length;
  const featureIndexes = [];
  for (let featureIndex = 0; featureIndex < featureCount; featureIndex += 1) {
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const vector of vectors) {
      minimum = Math.min(minimum, vector[featureIndex]);
      maximum = Math.max(maximum, vector[featureIndex]);
    }
    if (minimum < maximum) {
      featureIndexes.push({ featureIndex, minimum, maximum });
    }
  }

  if (!featureIndexes.length) {
    return { size: vectors.length };
  }

  const selected = featureIndexes[
    Math.floor(random() * featureIndexes.length)
  ];
  const splitValue =
    selected.minimum +
    random() * (selected.maximum - selected.minimum);
  const leftVectors = [];
  const rightVectors = [];
  for (const vector of vectors) {
    if (vector[selected.featureIndex] < splitValue) {
      leftVectors.push(vector);
    } else {
      rightVectors.push(vector);
    }
  }

  if (!leftVectors.length || !rightVectors.length) {
    return { size: vectors.length };
  }

  return {
    featureIndex: selected.featureIndex,
    splitValue,
    left: buildTree(leftVectors, depth + 1, maximumDepth, random),
    right: buildTree(rightVectors, depth + 1, maximumDepth, random),
  };
};

const validateNode = (node, featureCount, depth = 0) => {
  if (!node || typeof node !== "object" || depth > 64) {
    throw new TypeError("The Isolation Forest model contains an invalid tree.");
  }
  if (Number.isSafeInteger(node.size) && node.size >= 0) {
    return;
  }
  if (
    !Number.isSafeInteger(node.featureIndex) ||
    node.featureIndex < 0 ||
    node.featureIndex >= featureCount ||
    !Number.isFinite(node.splitValue)
  ) {
    throw new TypeError("The Isolation Forest model contains an invalid split.");
  }
  validateNode(node.left, featureCount, depth + 1);
  validateNode(node.right, featureCount, depth + 1);
};

const validateForest = (forest, expectedFeatureCount) => {
  if (
    !forest ||
    forest.formatVersion !== FOREST_FORMAT_VERSION ||
    !Number.isSafeInteger(forest.sampleSize) ||
    forest.sampleSize < 2 ||
    !Array.isArray(forest.trees) ||
    forest.trees.length < 1 ||
    forest.trees.length > MAX_TREE_COUNT
  ) {
    throw new TypeError("The stored Isolation Forest model is invalid.");
  }
  for (const tree of forest.trees) {
    validateNode(tree, expectedFeatureCount);
  }
  return forest;
};

const fitIsolationForest = (
  vectors,
  {
    treeCount = DEFAULT_TREE_COUNT,
    sampleSize = 256,
    seed = 41,
  } = {}
) => {
  const featureCount = validateVectors(vectors);
  if (
    !Number.isSafeInteger(treeCount) ||
    treeCount < 1 ||
    treeCount > MAX_TREE_COUNT
  ) {
    throw new RangeError(`treeCount must be between 1 and ${MAX_TREE_COUNT}.`);
  }
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError("seed must be an integer.");
  }

  const resolvedSampleSize = Math.min(
    vectors.length,
    Math.max(2, sampleSize)
  );
  const random = createRandom(seed);
  const maximumDepth = Math.ceil(Math.log2(resolvedSampleSize));
  const trees = [];

  for (let treeIndex = 0; treeIndex < treeCount; treeIndex += 1) {
    const remaining = [...vectors];
    const sample = [];
    for (let index = 0; index < resolvedSampleSize; index += 1) {
      const selectedIndex = Math.floor(random() * remaining.length);
      sample.push(remaining[selectedIndex]);
      remaining.splice(selectedIndex, 1);
    }
    trees.push(buildTree(sample, 0, maximumDepth, random));
  }

  return {
    formatVersion: FOREST_FORMAT_VERSION,
    sampleSize: resolvedSampleSize,
    featureCount,
    trees,
  };
};

const pathLength = (node, vector, depth) => {
  if (Number.isSafeInteger(node.size)) {
    return depth + averagePathLength(node.size);
  }
  return pathLength(
    vector[node.featureIndex] < node.splitValue ? node.left : node.right,
    vector,
    depth + 1
  );
};

const scoreIsolationForest = (forest, vector) => {
  if (
    !Array.isArray(vector) ||
    vector.length !== forest.featureCount ||
    vector.some((value) => !Number.isFinite(value))
  ) {
    throw new TypeError("Inference requires a finite vector matching the model.");
  }
  validateForest(forest, forest.featureCount);

  const normalization = averagePathLength(forest.sampleSize);
  if (normalization === 0) return 0.5;

  const averageLength =
    forest.trees.reduce(
      (total, tree) => total + pathLength(tree, vector, 0),
      0
    ) / forest.trees.length;
  return 2 ** (-averageLength / normalization);
};

module.exports = {
  DEFAULT_TREE_COUNT,
  FOREST_FORMAT_VERSION,
  fitIsolationForest,
  scoreIsolationForest,
  validateForest,
};
