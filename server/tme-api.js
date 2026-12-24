// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');

function loadApiJson(filename) {
  const apiPath = path.join(__dirname, '..', filename);
  
  if (!fs.existsSync(apiPath)) {
    return null;
  }

  try {
    const content = fs.readFileSync(apiPath, 'utf-8');
    const data = JSON.parse(content);
    return data;
  } catch (err) {
    console.warn('Failed to load ' + filename + ':', err.message);
    return null;
  }
}

function mergeApiData(tmeApi, tslApi) {
  const merged = {
    name: 'TME + TSL API',
    description: 'Combined TME runtime and TSL library API reference',
    items: []
  };

  if (tmeApi && tmeApi.items) {
    merged.items = merged.items.concat(tmeApi.items);
  }

  if (tslApi && tslApi.items) {
    merged.items = merged.items.concat(tslApi.items);
  }

  return merged;
}

function englishText(value, fallback = '') {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return value.en || fallback;
  return fallback;
}

function getApiCompletionItems(projectPath) {
  const tmeApi = loadApiJson('api.json');
  const tslApi = loadApiJson('tsl-api.json');
  const merged = mergeApiData(tmeApi, tslApi);

  const completionItems = [];

  for (const item of merged.items) {
    const hasParams = item.parameters && item.parameters.length > 0;
    const kind = hasParams ? 'function' : 'property';
    const detailLabel = hasParams ? 'function' : 'property';
    const desc = englishText(item.description);
    const rd = englishText(item.returnDesc, 'No return value');
    const base = {
      label: item.name,
      kind: kind,
      detail: detailLabel,
      signature: item.signature || '',
      description: desc,
      returnDesc: rd
    };
    if (hasParams) {
      base.parameters = (item.parameters || []).map(p => {
        const pd = englishText(p.description);
        return { name: p.name, type: p.type, required: p.required || false, description: pd };
      });
    }
    completionItems.push(base);
  }

  return completionItems;
}

function getApiSignature(projectPath, functionName) {
  const tmeApi = loadApiJson('api.json');
  const tslApi = loadApiJson('tsl-api.json');
  const merged = mergeApiData(tmeApi, tslApi);

  for (const item of merged.items) {
    if (item.name === functionName) {
      return {
        name: item.name,
        signature: item.signature || '',
        parameters: (item.parameters || []).map(p => ({
          name: p.name,
          type: p.type,
          required: p.required || false,
          description: englishText(p.description)
        })),
        description: englishText(item.description)
      };
    }
  }

  return null;
}

function getApiHover(projectPath, symbolName) {
  const signature = getApiSignature(projectPath, symbolName);
  if (!signature) return null;

  return {
    name: signature.name,
    signature: signature.signature,
    description: signature.description,
    parameters: signature.parameters
  };
}

function getTslApiItems() {
  const tslApi = loadApiJson('tsl-api.json');
  if (!tslApi || !tslApi.items) return [];
  return tslApi.items;
}

function getTmeApiItems() {
  const tmeApi = loadApiJson('api.json');
  if (!tmeApi || !tmeApi.items) return [];
  return tmeApi.items;
}

module.exports = { loadApiJson, mergeApiData, getApiCompletionItems, getApiSignature, getApiHover, getTslApiItems, getTmeApiItems };
