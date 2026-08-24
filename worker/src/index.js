const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Company-ID",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function error(message, status = 400) {
  return json({ success: false, error: message }, status);
}

function dataUrlToBytes(dataUrl = "") {
  const match = String(dataUrl).match(/^data:([^;,]+)?;base64,(.+)$/);
  if (!match) throw new Error("A valid base64 file payload is required.");
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { mimeType: match[1] || "application/octet-stream", bytes };
}

function companyIdFrom(request) {
  const raw = request.headers.get("X-Company-ID") || "1";
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

async function body(request) {
  try { return await request.json(); }
  catch { throw new Error("A valid JSON body is required."); }
}

function routeId(pathname, base) {
  const match = pathname.match(new RegExp(`^${base}/(\\d+)/?$`));
  return match ? Number(match[1]) : null;
}

async function audit(env, companyId, action, entityType, entityId, details = "") {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_log (company_id, action, entity_type, entity_id, details)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(companyId, action, entityType, entityId || null, details).run();
  } catch (e) {
    console.warn("Audit logging skipped:", e.message);
  }
}

async function workflowEvent(env, companyId, eventType, title, details = "", refs = {}) {
  try {
    await env.DB.prepare(
      `INSERT INTO workflow_events
       (company_id,event_type,title,details,property_id,application_id,lease_id,tenancy_id,tenant_id)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).bind(companyId,eventType,title,details||"",refs.property_id||null,refs.application_id||null,
      refs.lease_id||null,refs.tenancy_id||null,refs.tenant_id||null).run();
  } catch (e) { console.warn("Workflow event logging skipped:", e.message); }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: JSON_HEADERS });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const companyId = companyIdFrom(request);

    try {
      if (path === "/api/status" && request.method === "GET") {
        return json({ system: "ORMS", status: "online", version: "6.1.18", company_id: companyId });
      }

      if (path === "/api/dashboard" && request.method === "GET") {
        const [properties, applications, leases, tenants] = await Promise.all([
          env.DB.prepare(`SELECT COUNT(*) count FROM properties WHERE company_id=?`).bind(companyId).first(),
          env.DB.prepare(`SELECT COUNT(*) count FROM applications WHERE company_id=?`).bind(companyId).first(),
          env.DB.prepare(`SELECT COUNT(*) count FROM leases WHERE company_id=? AND status='Active'`).bind(companyId).first(),
          env.DB.prepare(`SELECT COUNT(*) count FROM tenants WHERE company_id=? AND status='Active'`).bind(companyId).first()
        ]);
        return json({
          properties: properties?.count || 0,
          applications: applications?.count || 0,
          active_leases: leases?.count || 0,
          active_tenants: tenants?.count || 0
        });
      }

      if (path === "/api/settings" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT name, value FROM settings WHERE company_id=? ORDER BY name"
        ).bind(companyId).all();
        return json(Object.fromEntries((results || []).map(row => [row.name, row.value ?? ""])));
      }

      if (path === "/api/settings" && request.method === "PUT") {
        const data = await body(request);
        const settings = data.settings && typeof data.settings === "object" ? data.settings : data;
        for (const [name, value] of Object.entries(settings)) {
          await env.DB.prepare(
            `INSERT INTO settings (company_id, name, value) VALUES (?, ?, ?)
             ON CONFLICT(company_id, name) DO UPDATE SET value=excluded.value`
          ).bind(companyId, name, String(value ?? "")).run();
        }
        await audit(env, companyId, "UPDATE", "settings", null, `${Object.keys(settings).length} settings`);
        return json({ success: true, settings });
      }

      if (path === "/api/properties" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          `SELECT p.*,
                  COUNT(pa.id) appliance_count,
                  SUM(CASE WHEN pa.serial_number IS NOT NULL AND TRIM(pa.serial_number) <> '' THEN 1 ELSE 0 END) serial_count
           FROM properties p
           LEFT JOIN property_appliances pa ON pa.property_id=p.id AND pa.company_id=p.company_id
           WHERE p.company_id=? AND LOWER(COALESCE(p.status,'')) <> 'deleted'
           GROUP BY p.id
           ORDER BY p.id DESC`
        ).bind(companyId).all();
        return json(results);
      }

      if (path === "/api/properties" && request.method === "POST") {
        const d = await body(request);
        if (!d.name || !d.address) return error("Property name and address are required.");
        const result = await env.DB.prepare(
          `INSERT INTO properties
           (company_id,name,address,city,province,postal_code,rent,bedrooms,bathrooms,status)
           VALUES (?,?,?,?,?,?,?,?,?,?)`
        ).bind(
          companyId, d.name.trim(), d.address.trim(), d.city || "", d.province || "Ontario",
          d.postal_code || "", Number(d.rent || 0), Number(d.bedrooms || 0),
          Number(d.bathrooms || 0), d.status || "Available"
        ).run();
        await audit(env, companyId, "CREATE", "property", result.meta.last_row_id, d.name);
        return json({ success: true, message: "Property added.", id: result.meta.last_row_id }, 201);
      }

      const propertyId = routeId(path, "/api/properties");
      if (propertyId && request.method === "PUT") {
        const d = await body(request);
        const existing = await env.DB.prepare(
          `SELECT id FROM properties WHERE id=? AND company_id=?`
        ).bind(propertyId, companyId).first();
        if (!existing) return error("Property not found.", 404);
        if (!d.name || !d.address) return error("Property name and address are required.");
        await env.DB.prepare(
          `UPDATE properties SET name=?,address=?,city=?,province=?,postal_code=?,rent=?,
           bedrooms=?,bathrooms=?,status=?,updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND company_id=?`
        ).bind(
          d.name.trim(), d.address.trim(), d.city || "", d.province || "Ontario",
          d.postal_code || "", Number(d.rent || 0), Number(d.bedrooms || 0),
          Number(d.bathrooms || 0), d.status || "Available", propertyId, companyId
        ).run();
        await audit(env, companyId, "UPDATE", "property", propertyId, d.name);
        return json({ success: true, message: "Property updated.", id: propertyId });
      }
      const propertyArchiveMatch=path.match(/^\/api\/properties\/(\d+)\/archive$/);
      if(propertyArchiveMatch&&request.method==="POST"){
        const id=Number(propertyArchiveMatch[1]);const p=await env.DB.prepare(`SELECT id,name FROM properties WHERE id=? AND company_id=?`).bind(id,companyId).first();
        if(!p)return error("Property not found.",404);
        const active=await env.DB.prepare(`SELECT id FROM tenancies WHERE property_id=? AND company_id=? AND LOWER(COALESCE(status,'')) NOT IN ('closed','archived','ended') LIMIT 1`).bind(id,companyId).first();
        if(active)return error("This property has an active tenancy. Complete the tenancy/move-out before archiving it.",409);
        await env.DB.prepare(`UPDATE properties SET status='Archived',updated_at=CURRENT_TIMESTAMP WHERE id=? AND company_id=?`).bind(id,companyId).run();
        await audit(env,companyId,"ARCHIVE","property",id,p.name||"");return json({success:true,message:"Property archived. Historical records were preserved."});
      }
      const propertyRestoreMatch=path.match(/^\/api\/properties\/(\d+)\/restore$/);
      if(propertyRestoreMatch&&request.method==="POST"){
        const id=Number(propertyRestoreMatch[1]);const p=await env.DB.prepare(`SELECT id,name FROM properties WHERE id=? AND company_id=?`).bind(id,companyId).first();
        if(!p)return error("Property not found.",404);
        await env.DB.prepare(`UPDATE properties SET status='Available',updated_at=CURRENT_TIMESTAMP WHERE id=? AND company_id=?`).bind(id,companyId).run();
        await audit(env,companyId,"RESTORE","property",id,p.name||"");return json({success:true,message:"Property restored as Available."});
      }
      if(propertyId&&request.method==="DELETE"){
        const record=await env.DB.prepare(
          `SELECT id,name,address,status FROM properties WHERE id=? AND company_id=?`
        ).bind(propertyId,companyId).first();
        if(!record)return error("Property not found.",404);
        if(String(record.status||"").toLowerCase()!=="archived"){
          return error("Only an archived property can be permanently removed from the Property Archive.",409);
        }

        await env.DB.prepare(
          `DELETE FROM property_appliances WHERE property_id=? AND company_id=?`
        ).bind(propertyId,companyId).run();

        await env.DB.prepare(
          `UPDATE properties
             SET status='Deleted', updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND company_id=?`
        ).bind(propertyId,companyId).run();

        await audit(
          env,companyId,"PERMANENT_DELETE","property",propertyId,
          `${record.name||""} — removed from Property Archive; historical tenancy/lease/document links preserved`
        );

        return json({
          success:true,
          message:"Property removed from the Property Archive. Tenancy, lease, applicant and document archives were preserved."
        });
      }

      const propertyApplianceMatch = path.match(/^\/api\/properties\/(\d+)\/appliances$/);
      if (propertyApplianceMatch && request.method === "GET") {
        const appliancePropertyId = Number(propertyApplianceMatch[1]);
        const property = await env.DB.prepare(`SELECT id FROM properties WHERE id=? AND company_id=?`)
          .bind(appliancePropertyId, companyId).first();
        if (!property) return error("Property not found.", 404);
        const { results } = await env.DB.prepare(
          `SELECT * FROM property_appliances WHERE property_id=? AND company_id=? ORDER BY CASE asset_status WHEN 'Active' THEN 0 ELSE 1 END, asset_category, appliance_type,id`
        ).bind(appliancePropertyId, companyId).all();
        return json(results);
      }

      if (propertyApplianceMatch && request.method === "POST") {
        const appliancePropertyId = Number(propertyApplianceMatch[1]);
        const d = await body(request);
        if (!d.appliance_type || !d.appliance_type.trim()) return error("Appliance type is required.");
        const property = await env.DB.prepare(`SELECT id FROM properties WHERE id=? AND company_id=?`)
          .bind(appliancePropertyId, companyId).first();
        if (!property) return error("Property not found.", 404);
        const result = await env.DB.prepare(
          `INSERT INTO property_appliances
           (company_id,property_id,appliance_type,asset_category,asset_status,manufacturer,model_number,serial_number,purchase_date,
            install_date,warranty_expiry,condition,notes,photo_url,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`
        ).bind(
          companyId, appliancePropertyId, d.appliance_type.trim(), d.asset_category || "Appliance", d.asset_status || "Active", d.manufacturer || "",
          d.model_number || "", d.serial_number || "", d.purchase_date || null, d.install_date || null,
          d.warranty_expiry || null, d.condition || "Good", d.notes || "", d.photo_url || ""
        ).run();
        await audit(env, companyId, "CREATE", "appliance", result.meta.last_row_id, d.appliance_type);
        return json({ success:true, message:"Appliance added.", id:result.meta.last_row_id }, 201);
      }

      const applianceId = routeId(path, "/api/appliances");
      if (applianceId && request.method === "PUT") {
        const d = await body(request);
        if (!d.appliance_type || !d.appliance_type.trim()) return error("Appliance type is required.");
        const existing = await env.DB.prepare(`SELECT id FROM property_appliances WHERE id=? AND company_id=?`)
          .bind(applianceId, companyId).first();
        if (!existing) return error("Appliance not found.", 404);
        await env.DB.prepare(
          `UPDATE property_appliances SET appliance_type=?,asset_category=?,asset_status=?,manufacturer=?,model_number=?,serial_number=?,
           purchase_date=?,install_date=?,warranty_expiry=?,condition=?,notes=?,photo_url=?,updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND company_id=?`
        ).bind(
          d.appliance_type.trim(), d.asset_category || "Appliance", d.asset_status || "Active", d.manufacturer || "", d.model_number || "", d.serial_number || "",
          d.purchase_date || null, d.install_date || null, d.warranty_expiry || null,
          d.condition || "Good", d.notes || "", d.photo_url || "", applianceId, companyId
        ).run();
        await audit(env, companyId, "UPDATE", "appliance", applianceId, d.appliance_type);
        return json({ success:true, message:"Appliance updated.", id:applianceId });
      }

      const applianceConditionMatch = path.match(/^\/api\/appliances\/(\d+)\/condition$/);
      if (applianceConditionMatch && (request.method === "PATCH" || request.method === "PUT")) {
        const id = Number(applianceConditionMatch[1]);
        const d = await body(request);
        const condition = String(d.condition || "").trim();
        if (!condition) return error("Condition is required.");
        const existing = await env.DB.prepare(`SELECT id,appliance_type,notes FROM property_appliances WHERE id=? AND company_id=?`)
          .bind(id, companyId).first();
        if (!existing) return error("Appliance not found.", 404);
        const continuityNote = String(d.continuity_note || "").trim();
        const notes = continuityNote ? [existing.notes || "", continuityNote].filter(Boolean).join("\n") : (existing.notes || "");
        await env.DB.prepare(`UPDATE property_appliances SET condition=?,notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND company_id=?`)
          .bind(condition, notes, id, companyId).run();
        await audit(env, companyId, "CONDITION", "appliance", id, `${existing.appliance_type}: ${condition}`);
        return json({success:true,message:"Asset condition updated.",id,condition});
      }

      if (applianceId && request.method === "DELETE") {
        const existing = await env.DB.prepare(`SELECT appliance_type FROM property_appliances WHERE id=? AND company_id=?`)
          .bind(applianceId, companyId).first();
        if (!existing) return error("Appliance not found.", 404);
        await env.DB.prepare(`DELETE FROM property_appliances WHERE id=? AND company_id=?`)
          .bind(applianceId, companyId).run();
        await audit(env, companyId, "DELETE", "appliance", applianceId, existing.appliance_type);
        return json({ success:true, message:"Appliance deleted." });
      }

      if (path === "/api/applications" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          `SELECT a.*, p.name property_name, p.address property_address, p.rent property_rent,
                  v.verification_status, v.credit_score, v.income_to_rent_ratio
           FROM applications a
           LEFT JOIN properties p ON p.id=a.property_id AND p.company_id=a.company_id
           LEFT JOIN application_verification v ON v.application_id=a.id AND v.company_id=a.company_id
           WHERE a.company_id=? ORDER BY a.id DESC`
        ).bind(companyId).all();
        return json(results);
      }

      if (path === "/api/applications" && request.method === "POST") {
        const raw = await body(request);
        const isPublicApplication = Boolean(raw.applicationNumber || raw.propertyAddress || raw.firstName || raw.homePhone);

        const textValue = (value) => {
          if (value === undefined || value === null) return null;
          const cleaned = String(value).trim();
          return cleaned === "" || cleaned.toLowerCase() === "select" ? null : cleaned;
        };

        const numberValue = (value) => {
          if (value === undefined || value === null || value === "") return null;
          const cleaned = String(value).replace(/[$,]/g, "").trim();
          const parsed = Number(cleaned);
          return Number.isFinite(parsed) ? parsed : null;
        };

        const flagValue = (value) => {
          if (value === true || value === 1 || value === "1") return 1;
          const cleaned = String(value ?? "").trim().toLowerCase();
          return ["true", "yes", "y", "on", "checked", "accepted", "confirmed"].includes(cleaned) ? 1 : 0;
        };

        const publicLoans = (d) => JSON.stringify([
          { institution:d.loanInstitution1 || "", address:d.loanAddress1 || "", monthly_payment:d.loanPayment1 || "", balance:d.loanBalance1 || "" },
          { institution:d.loanInstitution2 || "", address:d.loanAddress2 || "", monthly_payment:d.loanPayment2 || "", balance:d.loanBalance2 || "" }
        ].filter(row => Object.values(row).some(value => String(value || "").trim())));

        const publicVehicles = (d) => JSON.stringify([
          { make_model:d.vehicleMake1 || "", year:d.vehicleYear1 || "", plate:d.vehiclePlate1 || "", province:d.vehicleProvince1 || "" },
          { make_model:d.vehicleMake2 || "", year:d.vehicleYear2 || "", plate:d.vehiclePlate2 || "", province:d.vehicleProvince2 || "" }
        ].filter(row => Object.values(row).some(value => String(value || "").trim())));

        let d = raw;
        let propertyId = Number(raw.property_id || 0) || null;

        if (isPublicApplication) {
          const applicationNumber = textValue(raw.applicationNumber);
          if (!applicationNumber || !/^ORCH-\d{4}-\d{6}$/.test(applicationNumber)) {
            return error("Valid application number is required.");
          }
          if (!textValue(raw.firstName) || !textValue(raw.lastName) || !textValue(raw.email) || !textValue(raw.homePhone)) {
            return error("First name, last name, email and home phone are required.");
          }
          if (!textValue(raw.dob)) return error("Date of birth is required.");
          if (!flagValue(raw.declaration)) return error("Declaration must be accepted.");
          if (!flagValue(raw.creditAuthorization)) return error("Credit check authorization is required.");
          if (!textValue(raw.applicantSignature) || !textValue(raw.applicantSignatureDate)) {
            return error("Applicant signature and signature date are required.");
          }

          const duplicate = await env.DB.prepare(
            `SELECT id FROM applications WHERE application_number=? AND company_id=? LIMIT 1`
          ).bind(applicationNumber, companyId).first();
          if (duplicate) {
            return json({
              success:false,
              error:"Application already received.",
              applicationId:duplicate.id,
              applicationNumber
            }, 409);
          }

          const propertyAddress = textValue(raw.propertyAddress) || "16 Orchard View Drive";
          const property = await env.DB.prepare(
            `SELECT id FROM properties
             WHERE company_id=? AND (LOWER(TRIM(address))=LOWER(TRIM(?)) OR LOWER(TRIM(name))=LOWER(TRIM(?)))
             LIMIT 1`
          ).bind(companyId, propertyAddress, propertyAddress).first();
          if (!property) return error(`Property not found for ${propertyAddress}.`, 404);
          propertyId = property.id;

          const extraNotes = [
            textValue(raw.unitSize) ? `Unit size requested: ${textValue(raw.unitSize)}` : "",
            textValue(raw.coEmploymentLength) ? `Co-applicant employment length: ${textValue(raw.coEmploymentLength)}` : "",
            textValue(raw.coIdType) ? `Co-applicant ID type: ${textValue(raw.coIdType)}` : "",
            textValue(raw.coIdLastFour) ? `Co-applicant ID last four: ${textValue(raw.coIdLastFour)}` : ""
          ].filter(Boolean).join("\n");

          d = {
            property_id: propertyId,
            first_name: raw.firstName,
            middle_initial: raw.middleInitial,
            last_name: raw.lastName,
            email: raw.email,
            phone: raw.homePhone,
            work_phone: raw.workPhone,
            date_of_birth: raw.dob,
            marital_status: raw.maritalStatus,
            id_type: raw.idType,
            id_last_four: raw.idLastFour,
            co_first_name: raw.coFirstName,
            co_last_name: raw.coLastName,
            co_email: raw.coEmail,
            co_phone: raw.coPhone,
            other_residents: raw.otherResidents,
            move_in_date: raw.moveInDate,
            occupants: null,
            pets: raw.pets,
            number_of_pets: raw.numberOfPets,
            pet_details: null,
            current_address: raw.presentAddress,
            city: null,
            province: null,
            postal_code: null,
            time_at_address: raw.timeAtAddress,
            current_rent: raw.currentRent,
            current_landlord: raw.currentLandlord,
            current_landlord_phone: raw.currentLandlordPhone,
            reason_leaving: raw.reasonLeaving,
            previous_address_1: raw.previousAddress1,
            previous_address_2: raw.previousAddress2,
            employer: raw.employer,
            position: null,
            employment_length: raw.employmentLength,
            income: raw.income,
            income_frequency: null,
            supervisor: raw.supervisor,
            employer_address: raw.employerAddress,
            co_employer: raw.coEmployer,
            co_position: null,
            co_income: raw.coIncome,
            co_supervisor: raw.coSupervisor,
            other_income: raw.otherIncome,
            loans: publicLoans(raw),
            vehicles: publicVehicles(raw),
            emergency_name: raw.emergencyName,
            emergency_phone: raw.emergencyPhone,
            emergency_address: raw.emergencyAddress,
            emergency_relationship: raw.emergencyRelationship,
            smoke: raw.smoke,
            evicted: raw.evicted,
            broken_lease: raw.brokenLease,
            declaration_accepted: raw.declaration,
            credit_authorization: raw.creditAuthorization,
            applicant_signature: raw.applicantSignature,
            signature_date: raw.applicantSignatureDate,
            co_applicant_signature: raw.coApplicantSignature,
            co_signature_date: raw.coApplicantSignatureDate,
            notes: extraNotes,
            application_number: applicationNumber,
            source: "Public Website",
            submitted_at: textValue(raw.submissionDate) || new Date().toISOString(),
            payload_json: JSON.stringify(raw)
          };
        } else {
          if (!d.property_id || !d.first_name || !d.last_name || !d.email || !d.phone) {
            return error("Property, first name, last name, email and phone are required.");
          }
          const property = await env.DB.prepare(
            `SELECT id FROM properties WHERE id=? AND company_id=?`
          ).bind(Number(d.property_id), companyId).first();
          if (!property) return error("Property not found.", 404);
          propertyId = Number(d.property_id);
        }

        const columns = [
          "company_id", "property_id", "first_name", "middle_initial", "last_name",
          "email", "phone", "work_phone", "date_of_birth", "marital_status",
          "id_type", "id_last_four", "co_first_name", "co_last_name", "co_email",
          "co_phone", "other_residents", "move_in_date", "occupants", "pets",
          "number_of_pets", "pet_details", "current_address", "city", "province",
          "postal_code", "time_at_address", "current_rent", "current_landlord",
          "current_landlord_phone", "reason_leaving", "previous_address_1",
          "previous_address_2", "employer", "position", "employment_length", "income",
          "income_frequency", "supervisor", "employer_address", "co_employer",
          "co_position", "co_income", "co_supervisor", "other_income", "loans",
          "vehicles", "emergency_name", "emergency_phone", "emergency_address",
          "emergency_relationship", "smoke", "evicted", "broken_lease",
          "declaration_accepted", "credit_authorization", "applicant_signature",
          "signature_date", "co_applicant_signature", "co_signature_date", "notes", "status",
          "application_number", "source", "submitted_at", "credit_authorized", "payload_json"
        ];

        const values = [
          companyId, propertyId, textValue(d.first_name), textValue(d.middle_initial), textValue(d.last_name),
          textValue(d.email), textValue(d.phone), textValue(d.work_phone), textValue(d.date_of_birth), textValue(d.marital_status),
          textValue(d.id_type), textValue(d.id_last_four), textValue(d.co_first_name), textValue(d.co_last_name), textValue(d.co_email),
          textValue(d.co_phone), textValue(d.other_residents), textValue(d.move_in_date), numberValue(d.occupants) ?? 1, textValue(d.pets) ?? "No",
          numberValue(d.number_of_pets) ?? 0, textValue(d.pet_details), textValue(d.current_address), textValue(d.city), textValue(d.province),
          textValue(d.postal_code), textValue(d.time_at_address), numberValue(d.current_rent), textValue(d.current_landlord),
          textValue(d.current_landlord_phone), textValue(d.reason_leaving), textValue(d.previous_address_1), textValue(d.previous_address_2),
          textValue(d.employer), textValue(d.position), textValue(d.employment_length), numberValue(d.income), textValue(d.income_frequency),
          textValue(d.supervisor), textValue(d.employer_address), textValue(d.co_employer), textValue(d.co_position), numberValue(d.co_income),
          textValue(d.co_supervisor), textValue(d.other_income), textValue(d.loans), textValue(d.vehicles), textValue(d.emergency_name),
          textValue(d.emergency_phone), textValue(d.emergency_address), textValue(d.emergency_relationship), flagValue(d.smoke), flagValue(d.evicted),
          flagValue(d.broken_lease), flagValue(d.declaration_accepted), flagValue(d.credit_authorization), textValue(d.applicant_signature),
          textValue(d.signature_date), textValue(d.co_applicant_signature), textValue(d.co_signature_date), textValue(d.notes), "Submitted",
          textValue(d.application_number), textValue(d.source) || (isPublicApplication ? "Public Website" : "Manual"),
          textValue(d.submitted_at) || new Date().toISOString(), flagValue(d.credit_authorization), textValue(d.payload_json)
        ];

        const placeholders = columns.map(() => "?").join(",");
        const result = await env.DB.prepare(
          `INSERT INTO applications (${columns.join(",")}) VALUES (${placeholders})`
        ).bind(...values).run();

        await audit(env, companyId, "CREATE", "application", result.meta.last_row_id,
          `${textValue(d.first_name) || ""} ${textValue(d.last_name) || ""}`.trim());

        if (isPublicApplication) {
          await workflowEvent(env, companyId, "PUBLIC_APPLICATION_RECEIVED", "Public rental application received",
            `${d.application_number}: ${textValue(d.first_name) || ""} ${textValue(d.last_name) || ""}`.trim(),
            { property_id: propertyId, application_id: result.meta.last_row_id });
          return json({
            success:true,
            message:"Application received by ORMS.",
            applicationId:result.meta.last_row_id,
            applicationNumber:d.application_number,
            status:"Submitted"
          }, 201);
        }

        return json({ success: true, id: result.meta.last_row_id, status: "Submitted" }, 201);
      }

      const applicationDocumentsMatch = path.match(/^\/api\/applications\/(\d+)\/documents$/);
      if (applicationDocumentsMatch && request.method === "GET") {
        const applicationId = Number(applicationDocumentsMatch[1]);
        const { results } = await env.DB.prepare(
          `SELECT * FROM application_documents WHERE application_id=? AND company_id=? ORDER BY id DESC`
        ).bind(applicationId, companyId).all();
        return json({ documents: results || [] });
      }

      if (applicationDocumentsMatch && request.method === "POST") {
        const applicationId = Number(applicationDocumentsMatch[1]);
        const owner = await env.DB.prepare(
          `SELECT id FROM applications WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();
        if (!owner) return error("Application not found.", 404);

        const d = await body(request);
        if (!d.document_type || !d.original_name || !d.file_data) {
          return error("Document type, file name and file data are required.");
        }
        const result = await env.DB.prepare(
          `INSERT INTO application_documents
           (company_id, application_id, document_type, file_name, original_name, storage_key,
            mime_type, file_size, file_data, verification_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Received', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
        ).bind(
          companyId,
          applicationId,
          String(d.document_type),
          String(d.original_name),
          String(d.original_name),
          `d1:${applicationId}:${Date.now()}`,
          String(d.mime_type || "application/octet-stream"),
          Number(d.file_size || 0),
          String(d.file_data)
        ).run();

        await audit(env, companyId, "UPLOAD", "application_document", result.meta.last_row_id, String(d.original_name));
        return json({ success: true, id: result.meta.last_row_id }, 201);
      }

      const applicationDocumentItemMatch = path.match(/^\/api\/applications\/(\d+)\/documents\/(\d+)$/);
      if (applicationDocumentItemMatch && request.method === "DELETE") {
        const applicationId = Number(applicationDocumentItemMatch[1]);
        const documentId = Number(applicationDocumentItemMatch[2]);
        const result = await env.DB.prepare(
          `DELETE FROM application_documents WHERE id=? AND application_id=? AND company_id=?`
        ).bind(documentId, applicationId, companyId).run();
        if (!result.meta.changes) return error("Document not found.", 404);
        await audit(env, companyId, "DELETE", "application_document", documentId, "");
        return json({ success: true });
      }

      const applicationDocumentFileMatch = path.match(/^\/api\/applications\/(\d+)\/documents\/(\d+)\/file$/);
      if (applicationDocumentFileMatch && request.method === "GET") {
        const applicationId = Number(applicationDocumentFileMatch[1]);
        const documentId = Number(applicationDocumentFileMatch[2]);
        const record = await env.DB.prepare(
          `SELECT original_name, file_name, mime_type, file_data
           FROM application_documents
           WHERE id=? AND application_id=? AND company_id=?`
        ).bind(documentId, applicationId, companyId).first();
        if (!record || !record.file_data) return error("Document file not found.", 404);
        const decoded = dataUrlToBytes(record.file_data);
        return new Response(decoded.bytes, {
          status: 200,
          headers: {
            "Content-Type": record.mime_type || decoded.mimeType,
            "Content-Disposition": `inline; filename="${String(record.original_name || record.file_name || "document").replace(/"/g, "")}"`,
            "Access-Control-Allow-Origin": "*"
          }
        });
      }

      const applicationCommunicationsMatch = path.match(/^\/api\/applications\/(\d+)\/communications$/);
      if (applicationCommunicationsMatch && request.method === "GET") {
        const applicationId = Number(applicationCommunicationsMatch[1]);
        const owner = await env.DB.prepare(
          `SELECT id FROM applications WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();
        if (!owner) return error("Application not found.", 404);
        const { results } = await env.DB.prepare(
          `SELECT * FROM application_communications WHERE application_id=? ORDER BY created_at DESC, id DESC`
        ).bind(applicationId).all();
        return json({ communications: results || [] });
      }

      if (applicationCommunicationsMatch && request.method === "POST") {
        const applicationId = Number(applicationCommunicationsMatch[1]);
        const owner = await env.DB.prepare(
          `SELECT id FROM applications WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();
        if (!owner) return error("Application not found.", 404);
        const d = await body(request);
        if (!String(d.details || "").trim()) return error("Communication details are required.");
        const result = await env.DB.prepare(
          `INSERT INTO application_communications
           (application_id, communication_type, direction, subject, details, outcome, communication_status, follow_up_date, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
        ).bind(
          applicationId,
          String(d.communication_type || "Note"),
          String(d.direction || "Outgoing"),
          String(d.subject || ""),
          String(d.details).trim(),
          String(d.outcome || ""),
          String(d.communication_status || "Open"),
          d.follow_up_date ? String(d.follow_up_date) : null,
          String(d.created_by || "Tony Carere")
        ).run();
        return json({ success: true, id: result.meta.last_row_id }, 201);
      }

      const applicationCommunicationItemMatch = path.match(/^\/api\/applications\/(\d+)\/communications\/(\d+)$/);
      if (applicationCommunicationItemMatch && ["PUT", "DELETE"].includes(request.method)) {
        const applicationId = Number(applicationCommunicationItemMatch[1]);
        const communicationId = Number(applicationCommunicationItemMatch[2]);
        const owner = await env.DB.prepare(
          `SELECT a.id FROM applications a
           JOIN application_communications c ON c.application_id=a.id
           WHERE a.id=? AND a.company_id=? AND c.id=?`
        ).bind(applicationId, companyId, communicationId).first();
        if (!owner) return error("Communication not found.", 404);

        if (request.method === "DELETE") {
          await env.DB.prepare(`DELETE FROM application_communications WHERE id=? AND application_id=?`)
            .bind(communicationId, applicationId).run();
          return json({ success: true });
        }

        const d = await body(request);
        if (!String(d.details || "").trim()) return error("Communication details are required.");
        await env.DB.prepare(
          `UPDATE application_communications
           SET communication_type=?, direction=?, subject=?, details=?, outcome=?, communication_status=?, follow_up_date=?, created_by=?, updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND application_id=?`
        ).bind(
          String(d.communication_type || "Note"),
          String(d.direction || "Outgoing"),
          String(d.subject || ""),
          String(d.details).trim(),
          String(d.outcome || ""),
          String(d.communication_status || "Open"),
          d.follow_up_date ? String(d.follow_up_date) : null,
          String(d.created_by || "Tony Carere"),
          communicationId,
          applicationId
        ).run();
        return json({ success: true });
      }

      const applicationDeclarationsMatch =
        path.match(/^\/api\/applications\/(\d+)\/declarations$/);

      if (applicationDeclarationsMatch && request.method === "PUT") {
        const applicationId = Number(applicationDeclarationsMatch[1]);
        const existing = await env.DB.prepare(
          `SELECT id FROM applications WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();

        if (!existing) return error("Application not found.", 404);

        const d = await body(request);

        const declarationFlag = (value) => {
          if (value === true || value === 1 || value === "1") return 1;
          const normalized = String(value ?? "").trim().toLowerCase();
          return ["true","yes","y","on","checked","accepted","confirmed"].includes(normalized) ? 1 : 0;
        };

        const flags = {
          smoke: declarationFlag(d.smoke),
          evicted: declarationFlag(d.evicted),
          broken_lease: declarationFlag(d.broken_lease),
          declaration_accepted: declarationFlag(d.declaration_accepted),
          credit_authorization: declarationFlag(d.credit_authorization)
        };

        await env.DB.prepare(
          `UPDATE applications
           SET smoke=?,
               evicted=?,
               broken_lease=?,
               declaration_accepted=?,
               credit_authorization=?,
               updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND company_id=?`
        ).bind(
          flags.smoke,
          flags.evicted,
          flags.broken_lease,
          flags.declaration_accepted,
          flags.credit_authorization,
          applicationId,
          companyId
        ).run();

        const saved = await env.DB.prepare(
          `SELECT smoke, evicted, broken_lease, declaration_accepted, credit_authorization
           FROM applications
           WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();

        await audit(
          env,
          companyId,
          "UPDATE_DECLARATIONS",
          "application",
          applicationId,
          JSON.stringify(saved || {})
        );

        return json({
          success: true,
          message: "Application declarations saved.",
          declarations: saved || {}
        });
      }

      const applicationId = routeId(path, "/api/applications");
      if (applicationId && request.method === "GET") {
        const application = await env.DB.prepare(
          `SELECT a.*, p.name property_name, p.address property_address, p.city property_city,
                  p.province property_province, p.rent property_rent,
                  v.verification_status, v.verification_date, v.identity_verified,
                  v.income_verified, v.employment_verified, v.landlord_verified,
                  v.credit_consent_verified, v.credit_check_completed, v.documents_complete,
                  v.application_information_confirmed, v.credit_score, v.income_to_rent_ratio,
                  v.verification_concerns, v.verification_notes, v.verified_by,
                  v.verification_item_states, v.verification_item_reasons
           FROM applications a
           LEFT JOIN properties p ON p.id=a.property_id AND p.company_id=a.company_id
           LEFT JOIN application_verification v ON v.application_id=a.id AND v.company_id=a.company_id
           WHERE a.id=? AND a.company_id=?`
        ).bind(applicationId, companyId).first();
        if (!application) return error("Application not found.", 404);
        const [documents, references, communications, leases] = await Promise.all([
          env.DB.prepare(`SELECT * FROM application_documents WHERE application_id=? AND company_id=? ORDER BY id DESC`).bind(applicationId, companyId).all(),
          env.DB.prepare(`SELECT * FROM application_references WHERE application_id=? AND company_id=? ORDER BY id DESC`).bind(applicationId, companyId).all(),
          env.DB.prepare(`SELECT * FROM application_communications WHERE application_id=? AND company_id=? ORDER BY id DESC`).bind(applicationId, companyId).all(),
          env.DB.prepare(`SELECT * FROM leases WHERE application_id=? AND company_id=? ORDER BY id DESC`).bind(applicationId, companyId).all()
        ]);
        return json({ ...application, documents: documents.results, references: references.results,
          communications: communications.results, leases: leases.results });
      }

      if (applicationId && request.method === "PUT") {
        const d = await body(request);
        const existing = await env.DB.prepare(
          `SELECT id,status FROM applications WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();
        if (!existing) return error("Application not found.", 404);
        const status = d.status || existing.status;
        const internalNotes = d.internal_notes ?? d.notes;

        if (d.status !== undefined || internalNotes !== undefined) {
          await env.DB.prepare(
            `UPDATE applications SET status=?, internal_notes=COALESCE(?, internal_notes), updated_at=CURRENT_TIMESTAMP
             WHERE id=? AND company_id=?`
          ).bind(status, internalNotes ?? null, applicationId, companyId).run();
        }

        if (d.application_details) {
          const a = d.application_details;
          const textValue = (value) => {
            if (value === undefined || value === null) return null;
            const cleaned = String(value).trim();
            return cleaned === "" ? null : cleaned;
          };
          const numberValue = (value) => {
            if (value === undefined || value === null || value === "") return null;
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : null;
          };
          const flagValue = (value) => {
            if (value === true || value === 1 || value === "1") return 1;
            const cleaned = String(value ?? "").trim().toLowerCase();
            return ["true", "yes", "y", "on", "checked", "accepted", "confirmed"].includes(cleaned) ? 1 : 0;
          };

          await env.DB.prepare(
            `UPDATE applications SET
              first_name=?, middle_initial=?, last_name=?, email=?, phone=?, work_phone=?,
              date_of_birth=?, marital_status=?, id_type=?, id_last_four=?,
              co_first_name=?, co_last_name=?, co_email=?, co_phone=?, other_residents=?,
              move_in_date=?, occupants=?, pets=?, number_of_pets=?, pet_details=?,
              current_address=?, city=?, province=?, postal_code=?, time_at_address=?,
              current_rent=?, current_landlord=?, current_landlord_phone=?, reason_leaving=?,
              previous_address_1=?, previous_address_2=?, previous_landlord=?, previous_landlord_phone=?,
              previous_rent=?, previous_residence_length=?, employer=?, position=?,
              employment_length=?, income=?, income_frequency=?, supervisor=?, employer_address=?,
              co_employer=?, co_position=?, co_income=?, co_supervisor=?, other_income=?, loans=?, vehicles=?,
              emergency_name=?, emergency_phone=?, emergency_address=?, emergency_relationship=?,
              smoke=?, evicted=?, broken_lease=?, declaration_accepted=?, credit_authorization=?,
              applicant_signature=?, signature_date=?, co_applicant_signature=?, co_signature_date=?, notes=?,
              updated_at=CURRENT_TIMESTAMP
             WHERE id=? AND company_id=?`
          ).bind(
            textValue(a.first_name), textValue(a.middle_initial), textValue(a.last_name),
            textValue(a.email), textValue(a.phone), textValue(a.work_phone),
            textValue(a.date_of_birth), textValue(a.marital_status), textValue(a.id_type), textValue(a.id_last_four),
            textValue(a.co_first_name), textValue(a.co_last_name), textValue(a.co_email), textValue(a.co_phone),
            textValue(a.other_residents), textValue(a.move_in_date), numberValue(a.occupants),
            textValue(a.pets) || "No", numberValue(a.number_of_pets) ?? 0, textValue(a.pet_details),
            textValue(a.current_address), textValue(a.city), textValue(a.province), textValue(a.postal_code),
            textValue(a.time_at_address), numberValue(a.current_rent), textValue(a.current_landlord),
            textValue(a.current_landlord_phone), textValue(a.reason_leaving), textValue(a.previous_address_1),
            textValue(a.previous_address_2), textValue(a.previous_landlord), textValue(a.previous_landlord_phone),
            numberValue(a.previous_rent), textValue(a.previous_residence_length), textValue(a.employer), textValue(a.position),
            textValue(a.employment_length), numberValue(a.income), textValue(a.income_frequency),
            textValue(a.supervisor), textValue(a.employer_address), textValue(a.co_employer),
            textValue(a.co_position), numberValue(a.co_income), textValue(a.co_supervisor),
            textValue(a.other_income), textValue(a.loans), textValue(a.vehicles), textValue(a.emergency_name),
            textValue(a.emergency_phone), textValue(a.emergency_address), textValue(a.emergency_relationship),
            flagValue(a.smoke), flagValue(a.evicted), flagValue(a.broken_lease),
            flagValue(a.declaration_accepted), flagValue(a.credit_authorization),
            textValue(a.applicant_signature), textValue(a.signature_date),
            textValue(a.co_applicant_signature), textValue(a.co_signature_date), textValue(a.notes),
            applicationId, companyId
          ).run();
        }

        if (d.references) {
          const r = d.references;
          await env.DB.prepare(
            `INSERT INTO application_references
             (company_id, application_id, landlord_reference_status, landlord_reference_notes,
              employer_reference_status, employer_reference_notes, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(application_id) DO UPDATE SET
              landlord_reference_status=COALESCE(excluded.landlord_reference_status, application_references.landlord_reference_status),
              landlord_reference_notes=COALESCE(excluded.landlord_reference_notes, application_references.landlord_reference_notes),
              employer_reference_status=COALESCE(excluded.employer_reference_status, application_references.employer_reference_status),
              employer_reference_notes=COALESCE(excluded.employer_reference_notes, application_references.employer_reference_notes),
              updated_at=CURRENT_TIMESTAMP`
          ).bind(
            companyId,
            applicationId,
            r.landlord_reference_status ?? null,
            r.landlord_reference_notes ?? null,
            r.employer_reference_status ?? null,
            r.employer_reference_notes ?? null
          ).run();
        }

        if (d.verification) {
          const v = d.verification;
          await env.DB.prepare(
            `INSERT INTO application_verification
             (company_id,application_id,verification_status,verification_date,identity_verified,
              income_verified,employment_verified,landlord_verified,credit_consent_verified,
              credit_check_completed,documents_complete,application_information_confirmed,
              credit_score,income_to_rent_ratio,verification_concerns,verification_notes,verified_by,
              verification_item_states,verification_item_reasons)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(application_id) DO UPDATE SET
              verification_status=excluded.verification_status,verification_date=excluded.verification_date,
              identity_verified=excluded.identity_verified,income_verified=excluded.income_verified,
              employment_verified=excluded.employment_verified,landlord_verified=excluded.landlord_verified,
              credit_consent_verified=excluded.credit_consent_verified,
              credit_check_completed=excluded.credit_check_completed,documents_complete=excluded.documents_complete,
              application_information_confirmed=excluded.application_information_confirmed,
              credit_score=excluded.credit_score,income_to_rent_ratio=excluded.income_to_rent_ratio,
              verification_concerns=excluded.verification_concerns,
              verification_notes=excluded.verification_notes,verified_by=excluded.verified_by,
              verification_item_states=excluded.verification_item_states,
              verification_item_reasons=excluded.verification_item_reasons,
              updated_at=CURRENT_TIMESTAMP`
          ).bind(
            companyId, applicationId, v.verification_status || "Pending", v.verification_date || null,
            v.identity_verified ? 1 : 0, v.income_verified ? 1 : 0, v.employment_verified ? 1 : 0,
            v.landlord_verified ? 1 : 0, v.credit_consent_verified ? 1 : 0,
            v.credit_check_completed ? 1 : 0, v.documents_complete ? 1 : 0,
            v.application_information_confirmed ? 1 : 0, v.credit_score ?? null,
            v.income_to_rent_ratio ?? null, v.verification_concerns || "",
            v.verification_notes || "", v.verified_by || "",
            JSON.stringify(v.verification_item_states || {}),
            JSON.stringify(v.verification_item_reasons || {})
          ).run();
        }
        await audit(env, companyId, "UPDATE", "application", applicationId, status);
        const updatedApplication = await env.DB.prepare(
          `SELECT * FROM applications WHERE id=? AND company_id=?`
        ).bind(applicationId, companyId).first();
        return json({
          success: true,
          message: "Application updated.",
          application: updatedApplication,
          declaration_flags: {
            smoke: Number(updatedApplication?.smoke || 0),
            evicted: Number(updatedApplication?.evicted || 0),
            broken_lease: Number(updatedApplication?.broken_lease || 0),
            declaration_accepted: Number(updatedApplication?.declaration_accepted || 0),
            credit_authorization: Number(updatedApplication?.credit_authorization || 0)
          }
        });
      }

      if (applicationId && request.method === "DELETE") {
        const record=await env.DB.prepare(`SELECT id,first_name,last_name,status FROM applications WHERE id=? AND company_id=?`).bind(applicationId,companyId).first();
        if(!record)return error("Application not found.",404);
        const applicationDeleteStatus=String(record.status||"").trim().toLowerCase();
        const deletableApplication=
          applicationDeleteStatus.startsWith("archived") ||
          applicationDeleteStatus==="declined";
        if(!deletableApplication){
          return error("Only an archived or declined application can be permanently deleted.",409);
        }
        const deps=await env.DB.prepare(
          `SELECT
             (SELECT COUNT(*) FROM leases WHERE application_id=? AND company_id=?) leases,
             (SELECT COUNT(*) FROM tenancies WHERE application_id=? AND company_id=?) tenancies,
             (SELECT COUNT(*) FROM tenants WHERE application_id=? AND company_id=?) tenants`
        ).bind(applicationId,companyId,applicationId,companyId,applicationId,companyId).first();
        if(Number(deps?.leases||0)+Number(deps?.tenancies||0)+Number(deps?.tenants||0)){
          return error(`This application is still connected to archive records (leases: ${deps?.leases||0}, tenancies: ${deps?.tenancies||0}). Delete those archived records first.`,409);
        }
        await env.DB.prepare(`DELETE FROM workflow_events WHERE application_id=? AND company_id=?`).bind(applicationId,companyId).run();
        await env.DB.prepare(`DELETE FROM application_communications WHERE application_id=? AND company_id=?`).bind(applicationId,companyId).run();
        await env.DB.prepare(`DELETE FROM application_documents WHERE application_id=? AND company_id=?`).bind(applicationId,companyId).run();
        await env.DB.prepare(`DELETE FROM application_references WHERE application_id=? AND company_id=?`).bind(applicationId,companyId).run();
        await env.DB.prepare(`DELETE FROM application_verification WHERE application_id=? AND company_id=?`).bind(applicationId,companyId).run();
        await env.DB.prepare(`DELETE FROM applications WHERE id=? AND company_id=?`).bind(applicationId,companyId).run();
        await audit(env,companyId,"PERMANENT_DELETE","application",applicationId,`${record.first_name||""} ${record.last_name||""}`.trim());
        return json({success:true,message:"Archived application permanently deleted."});
      }

      return json({message:"ORMS API Running"});
    } catch(e) {
      console.error(e);
      return error(e.message || "Unexpected ORMS API error.", 500);
    }
  }
};