"use strict";

const db = require("./db");

function list() {
  return db.prepare(`
    SELECT name, max_devices AS maxDevices,
      max_storage_bytes AS maxStorageBytes,
      max_cpu_cores AS maxCpuCores,
      max_ram_mb AS maxRamMb,
      allowed_android_versions_json AS allowedAndroidVersionsJson,
      updated_at AS updatedAt
    FROM account_plans
    WHERE name IN ('FREE', 'STANDARD', 'PRO')
    ORDER BY CASE name
      WHEN 'FREE' THEN 1
      WHEN 'STANDARD' THEN 2
      WHEN 'PRO' THEN 3
    END
  `).all().map(plan => ({
    name: plan.name,
    maxDevices: plan.maxDevices,
    maxStorageBytes: plan.maxStorageBytes,
    maxCpuCores: plan.maxCpuCores,
    maxRamMb: plan.maxRamMb,
    allowedAndroidVersions: JSON.parse(plan.allowedAndroidVersionsJson),
    updatedAt: plan.updatedAt
  }));
}

function get(name) {
  const plan = db.prepare(`
    SELECT name, max_devices AS maxDevices,
      max_storage_bytes AS maxStorageBytes,
      max_cpu_cores AS maxCpuCores,
      max_ram_mb AS maxRamMb,
      allowed_android_versions_json AS allowedAndroidVersionsJson,
      updated_at AS updatedAt
    FROM account_plans
    WHERE name = ?
  `).get(name);
  if (!plan) return null;
  return {
    name: plan.name,
    maxDevices: plan.maxDevices,
    maxStorageBytes: plan.maxStorageBytes,
    maxCpuCores: plan.maxCpuCores,
    maxRamMb: plan.maxRamMb,
    allowedAndroidVersions: JSON.parse(plan.allowedAndroidVersionsJson),
    updatedAt: plan.updatedAt
  };
}

module.exports = { get, list };
