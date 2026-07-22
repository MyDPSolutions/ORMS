function corsHeaders() {

return {

"Access-Control-Allow-Origin": "*",

"Access-Control-Allow-Methods":
"GET, POST, PUT, DELETE, OPTIONS",

"Access-Control-Allow-Headers":
"Content-Type"

};

}



export default {

async fetch(request, env) {


if (request.method === "OPTIONS") {

return new Response(null, {
headers: corsHeaders()
});

}



const url = new URL(request.url);





// API STATUS

if (url.pathname === "/api/status") {

return Response.json(

{

system:
"OrchardView Rental Management System",

status:
"online"

},

{

headers:corsHeaders()

}

);

}





// GET ALL PROPERTIES

if (
url.pathname === "/api/properties"
&&
request.method === "GET"
) {


const { results } =
await env.DB
.prepare(
"SELECT * FROM properties ORDER BY id DESC"
)
.all();



return Response.json(

results,

{

headers:corsHeaders()

}

);


}







// ADD PROPERTY

if (
url.pathname === "/api/properties"
&&
request.method === "POST"
) {


const data =
await request.json();



await env.DB
.prepare(

`
INSERT INTO properties

(name,address,city,province,rent,bedrooms,bathrooms,status)

VALUES

(?,?,?,?,?,?,?,?)

`

)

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



return Response.json(

{

message:
"Property Added"

},

{

headers:corsHeaders()

}

);


}







// UPDATE PROPERTY

if (

url.pathname.startsWith("/api/properties/")

&&

request.method === "PUT"

) {


const id =
url.pathname.split("/").pop();



const data =
await request.json();



await env.DB
.prepare(

`

UPDATE properties SET

name=?,

address=?,

city=?,

province=?,

rent=?,

bedrooms=?,

bathrooms=?,

status=?

WHERE id=?

`

)

.bind(

data.name,
data.address,
data.city,
data.province,
data.rent,
data.bedrooms,
data.bathrooms,
data.status,
id

)

.run();



return Response.json(

{

message:
"Property Updated"

},

{

headers:corsHeaders()

}

);


}







// DELETE PROPERTY

if (

url.pathname.startsWith("/api/properties/")

&&

request.method === "DELETE"

) {


const id =
url.pathname.split("/").pop();



await env.DB
.prepare(
"DELETE FROM properties WHERE id=?"
)

.bind(id)

.run();



return Response.json(

{

message:
"Property Deleted"

},

{

headers:corsHeaders()

}

);


}







return Response.json(

{

message:
"ORMS API Running"

},

{

headers:corsHeaders()

}

);



}

};