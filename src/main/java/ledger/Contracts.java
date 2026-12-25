package ledger;

import io.swagger.v3.oas.models.security.*;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.parameters.HeaderParameter;
import io.swagger.v3.oas.models.media.StringSchema;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.*;
import java.util.List;
import java.util.Map;

@Configuration
@Profile("!worker & !migrate")
class Contracts {
    @Bean OpenApiCustomizer securityContract() {
        return spec->{
            var components=spec.getComponents();
            components.addSecuritySchemes("session",new SecurityScheme().type(SecurityScheme.Type.APIKEY)
                .in(SecurityScheme.In.COOKIE).name("JSESSIONID"));
            components.addSecuritySchemes("worker",new SecurityScheme().type(SecurityScheme.Type.APIKEY)
                .in(SecurityScheme.In.HEADER).name("X-Worker"));
            for(String name:List.of("Opening","Transfer","Reason","Result","View","Report")){
                var schema=components.getSchemas().get(name);
                schema.setRequired(List.copyOf(schema.getProperties().keySet()));
            }
            spec.getPaths().forEach((path,item)->item.readOperationsMap().forEach((method,operation)->{
                boolean internal=path.startsWith("/internal/");
                if(!path.equals("/csrf")&&!path.endsWith("/session"))
                    operation.addSecurityItem(new SecurityRequirement().addList(internal?"worker":"session"));
                boolean write=method.name().equals("POST");
                if(write&&!internal)operation.addParametersItem(new HeaderParameter().name("X-CSRF-TOKEN")
                    .required(true).schema(new StringSchema()));
                String role=internal?"Signed worker":path.contains("/recovery")||write&&
                    (path.contains("/batches")||path.endsWith("/reverse")||path.endsWith("/accounts"))
                    ?"CONTROLLER":write?"OPERATOR or CONTROLLER":path.endsWith("/audit")?"AUDITOR or CONTROLLER":"Read";
                operation.addExtension("x-access",role);
                Map.of("400","Invalid request","401","Authentication required","403","Forbidden",
                    "404","Unavailable resource","409","Conflict","422","Invalid financial value","503","Database unavailable")
                    .forEach((code,message)->operation.getResponses().addApiResponse(code,new ApiResponse().description(message)));
            }));
        };
    }
}
