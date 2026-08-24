function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowedOrigins = new Set([
    "https://mydpsolutions.github.io",
    "http://127.0.0.1:8080",
    "http://localhost:8080"
  ]);

  return {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin) ? origin : "https://mydpsolutions.github.io",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Company-Id",
    "Vary": "Origin"
  };
}

function json(data, request, status = 200) {
  return Response.json(data, {
    status,
    headers: corsHeaders(request)
  });
}

function text(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

function accepted(value) {
  return value === true || value === 1 || text(value).toLowerCase() === "accepted" || text(value).toLowerCase() === "yes";
}

function validatePublicApplication(data) {
  const errors = [];

  if (!/^ORCH-\d{4}-\d{6}$/.test(text(data.applicationNumber))) {
    errors.push("Valid application number is required.");
  }
  if (!text(data.firstName)) errors.push("First name is required.");
  if (!text(data.lastName)) errors.push("Last name is required.");
  if (!text(data.email) || !text(data.email).includes("@")) errors.push("Valid email is required.");
  if (!text(data.homePhone)) errors.push("Home phone is required.");
  if (!text(data.dob)) errors.push("Date of birth is required.");
  if (!accepted(data.declaration)) errors.push("Declaration must be accepted.");
  if (!accepted(data.creditAuthorization)) errors.push("Credit check authorization is required.");
  if (!text(data.applicantSignature)) errors.push("Applicant signature is required.");
  if (!text(data.applicantSignatureDate)) errors.push("Applicant signature date is required.");

  return errors;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(request) });
    }

    const url = new URL(request.url);

    // API STATUS
    if (url.pathname === "/api/status") {
      return json({
        system: "OrchardView Rental Management System",
        status: "online"
      }, request);
    }

    // GET PROPERTIES
    if (url.pathname === "/api/properties" && request.method === "GET") {
      const { results } = await env.DB
        .prepare("SELECT * FROM properties ORDER BY id DESC")
        .all();

      return json(results, request);
    }

    // ADD PROPERTY
    if (url.pathname === "/api/properties" && request.method === "POST") {
      const data = await request.json();

      await env.DB
        .prepare(`
          INSERT INTO properties
            (name,address,city,province,rent,bedrooms,bathrooms,status)
          VALUES
            (?,?,?,?,?,?,?,?)
        `)
        .bind(
          data.name,
          data.address,
          data.city,
          data.province,
          data.rent,
          data.bedrooms,
          data.bathrooms,
          data.status
        )
        .run();

      return json({ message: "Property Added" }, request, 201);
    }

    // DELETE PROPERTY
    if (url.pathname.startsWith("/api/properties/") && request.method === "DELETE") {
      const id = url.pathname.split("/").pop();

      await env.DB
        .prepare("DELETE FROM properties WHERE id=?")
        .bind(id)
        .run();

      return json({ message: "Property Deleted" }, request);
    }

    // LIST APPLICATIONS
    if (url.pathname === "/api/applications" && request.method === "GET") {
      const { results } = await env.DB
        .prepare(`
          SELECT
            id,
            application_number,
            property_id,
            first_name,
            last_name,
            email,
            phone,
            status,
            source,
            submitted_at,
            created_at
          FROM applications
          ORDER BY id DESC
        `)
        .all();

      return json(results, request);
    }

    // PUBLIC RENTAL APPLICATION INTAKE
    if (url.pathname === "/api/applications" && request.method === "POST") {
      let data;

      try {
        data = await request.json();
      } catch {
        return json({ error: "Invalid JSON payload." }, request, 400);
      }

      const errors = validatePublicApplication(data);
      if (errors.length) {
        return json({ error: "Application validation failed.", details: errors }, request, 400);
      }

      const applicationNumber = text(data.applicationNumber);

      const duplicate = await env.DB
        .prepare("SELECT id FROM applications WHERE application_number = ? LIMIT 1")
        .bind(applicationNumber)
        .first();

      if (duplicate) {
        return json({
          error: "Application already received.",
          applicationId: duplicate.id,
          applicationNumber
        }, request, 409);
      }

      let propertyId = null;
      const propertyAddress = text(data.propertyAddress || "16 Orchard View Drive");

      if (propertyAddress) {
        const property = await env.DB
          .prepare(`
            SELECT id
            FROM properties
            WHERE lower(address) = lower(?)
               OR lower(name) = lower(?)
            LIMIT 1
          `)
          .bind(propertyAddress, propertyAddress)
          .first();

        if (property) propertyId = property.id;
      }

      const submittedAt = text(data.submissionDate) || new Date().toISOString();
      const payloadJson = JSON.stringify(data);

      const result = await env.DB
        .prepare(`
          INSERT INTO applications (
            property_id,
            first_name,
            last_name,
            email,
            phone,
            status,
            application_number,
            source,
            submitted_at,
            date_of_birth,
            credit_authorized,
            applicant_signature,
            payload_json
          ) VALUES (?, ?, ?, ?, ?, 'Submitted', ?, 'Public Website', ?, ?, 1, ?, ?)
        `)
        .bind(
          propertyId,
          text(data.firstName),
          text(data.lastName),
          text(data.email),
          text(data.homePhone),
          applicationNumber,
          submittedAt,
          text(data.dob),
          text(data.applicantSignature),
          payloadJson
        )
        .run();

      return json({
        success: true,
        message: "Application received by ORMS.",
        applicationId: result.meta.last_row_id,
        applicationNumber,
        status: "Submitted"
      }, request, 201);
    }

    return json({ message: "ORMS API Running" }, request);
  }
};
