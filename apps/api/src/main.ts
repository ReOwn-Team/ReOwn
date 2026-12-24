import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureHttp } from "./config/http.config";
import { checkProductionEnv } from "./config/production-env";
import { setupOpenApi } from "./openapi/document";

async function bootstrap(): Promise<void> {
    const logger = new Logger("Config");
    checkProductionEnv(process.env, (message) => logger.warn(message));

    const app = await NestFactory.create(AppModule);

    app.enableShutdownHooks();

    configureHttp(app);

    setupOpenApi(app);

    const port = Number(process.env.PORT ?? 3000);
    await app.listen(port);
}

void bootstrap();
