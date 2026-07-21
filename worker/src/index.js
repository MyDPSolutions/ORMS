export default {


async fetch(request, env){


const url =
new URL(request.url);



if(url.pathname === "/api/status"){


return Response.json({

status:"online"

});


}





if(url.pathname === "/api/properties"){



const {results} =
await env.DB
.prepare(
"SELECT * FROM properties"
)
.all();



return Response.json(results);



}





return Response.json({

message:
"ORMS API Running"

});


}


};