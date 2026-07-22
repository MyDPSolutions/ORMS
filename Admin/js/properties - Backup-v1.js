const API =
"http://127.0.0.1:8787";



let properties = [];





async function loadProperties(){


    try {


        const response =
        await fetch(
            API + "/api/properties"
        );


        properties =
        await response.json();



        displayProperties(properties);



    }
    catch(error){


        console.error(error);


        document.getElementById(
            "propertyList"
        ).innerHTML =
        "<p>Error loading properties</p>";


    }


}







function displayProperties(list){


    let html="";



    if(list.length === 0){


        html =
        "<p>No properties found</p>";


    }



    list.forEach(property=>{


        html += `


        <div class="property-admin">


            <h3>
            ${property.name}
            </h3>


            <p>
            ${property.address}
            </p>


            <p>
            ${property.city}, ${property.province}
            </p>


            <p>
            <strong>
            Rent:
            </strong>
            $${property.rent}/month
            </p>


            <p>
            <strong>
            Status:
            </strong>
            ${property.status}
            </p>



        </div>


        `;


    });



    document.getElementById(
        "propertyList"
    ).innerHTML = html;


}







// OPEN MODAL


document
.getElementById(
"addPropertyBtn"
)
.onclick=function(){


    document.getElementById(
        "propertyModal"
    ).style.display="flex";


};







// CLOSE MODAL


document
.getElementById(
"closeModalBtn"
)
.onclick=function(){


    document.getElementById(
        "propertyModal"
    ).style.display="none";


};









// SAVE PROPERTY


document
.getElementById(
"savePropertyBtn"
)
.onclick=async function(){



const property = {


name:
document.getElementById(
"propertyName"
).value,


address:
document.getElementById(
"propertyAddress"
).value,


city:
document.getElementById(
"propertyCity"
).value,


province:
document.getElementById(
"propertyProvince"
).value,


rent:
Number(
document.getElementById(
"propertyRent"
).value
),


bedrooms:
Number(
document.getElementById(
"propertyBedrooms"
).value
),


bathrooms:
Number(
document.getElementById(
"propertyBathrooms"
).value
),


status:
document.getElementById(
"propertyStatus"
).value


};





await fetch(
API + "/api/properties",
{


method:"POST",


headers:{


"Content-Type":
"application/json"


},


body:
JSON.stringify(property)


});





document.getElementById(
"propertyModal"
).style.display="none";



loadProperties();



};







loadProperties();