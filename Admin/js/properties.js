const API = "http://127.0.0.1:8787";

let properties = [];

let editingId = null;



async function loadProperties(){

    try{

        const response = await fetch(
            API + "/api/properties"
        );

        properties = await response.json();

        displayProperties(properties);

    }
    catch(error){

        console.error(error);

        document.getElementById("propertyList").innerHTML =
        "<p>Error loading properties</p>";

    }

}







function displayProperties(list){

    let html = "";


    if(list.length === 0){

        html = "<p>No properties found</p>";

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
            <strong>Rent:</strong>
            $${property.rent}/month
            </p>


            <p>
            <strong>Bedrooms:</strong>
            ${property.bedrooms}
            </p>


            <p>
            <strong>Bathrooms:</strong>
            ${property.bathrooms}
            </p>


            <p>
            <strong>Status:</strong>
            ${property.status}
            </p>


            <button onclick="editProperty(${property.id})">
            Edit
            </button>


            <button 
            onclick="deleteProperty(${property.id})"
            style="background:#dc2626;">
            Delete
            </button>


        </div>


        `;


    });



    document.getElementById(
        "propertyList"
    ).innerHTML = html;


}









// OPEN ADD PROPERTY FORM


document
.getElementById("addPropertyBtn")
.onclick=function(){


    editingId = null;


    clearForm();


    document.getElementById(
        "propertyModal"
    ).style.display="flex";


};









// CLOSE FORM


document
.getElementById("closeModalBtn")
.onclick=function(){


    document.getElementById(
        "propertyModal"
    ).style.display="none";


};









// EDIT PROPERTY


window.editProperty=function(id){


    const property =
    properties.find(
        p => p.id === id
    );


    if(!property){
        return;
    }


    editingId = id;



    document.getElementById(
        "propertyName"
    ).value = property.name;


    document.getElementById(
        "propertyAddress"
    ).value = property.address;


    document.getElementById(
        "propertyCity"
    ).value = property.city;


    document.getElementById(
        "propertyProvince"
    ).value = property.province;


    document.getElementById(
        "propertyRent"
    ).value = property.rent;


    document.getElementById(
        "propertyBedrooms"
    ).value = property.bedrooms;


    document.getElementById(
        "propertyBathrooms"
    ).value = property.bathrooms;


    document.getElementById(
        "propertyStatus"
    ).value = property.status;



    document.getElementById(
        "propertyModal"
    ).style.display="flex";


};









// SAVE PROPERTY


document
.getElementById("savePropertyBtn")
.onclick=async function(){



const property = {


name:
propertyName.value,


address:
propertyAddress.value,


city:
propertyCity.value,


province:
propertyProvince.value,


rent:
Number(propertyRent.value),


bedrooms:
Number(propertyBedrooms.value),


bathrooms:
Number(propertyBathrooms.value),


status:
propertyStatus.value


};





let url =
API + "/api/properties";

let method = "POST";




if(editingId){


    url =
    API + "/api/properties/" + editingId;


    method = "PUT";

}



await fetch(url,{

method:method,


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









// DELETE PROPERTY


window.deleteProperty = async function(id){


const property =
properties.find(
p=>p.id===id
);



if(
confirm(
"Delete " + property.name + "?"
)

){


await fetch(

API + "/api/properties/" + id,

{

method:"DELETE"

}

);



loadProperties();



}


};








function clearForm(){


propertyName.value="";

propertyAddress.value="";

propertyCity.value="";

propertyProvince.value="Ontario";

propertyRent.value="";

propertyBedrooms.value="";

propertyBathrooms.value="";

propertyStatus.value="Available";


}







loadProperties();