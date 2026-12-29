FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Wms.Api/Wms.Api.csproj Wms.Api/
RUN dotnet restore Wms.Api/Wms.Api.csproj
COPY Wms.Api/ Wms.Api/
RUN dotnet publish Wms.Api/Wms.Api.csproj -c Release -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app/publish .
EXPOSE 5050
ENTRYPOINT ["dotnet", "Wms.Api.dll"]
