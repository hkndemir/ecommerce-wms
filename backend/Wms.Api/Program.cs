using Npgsql;
using Scalar.AspNetCore;
using Wms.Api.Grid;

var builder = WebApplication.CreateBuilder(args);

// Built-in .NET 10 OpenAPI specification
builder.Services.AddOpenApi();

// Shared PostgreSQL data source for parameterized grid queries and streaming export
var connStr = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
var gridDs = NpgsqlDataSource.Create(connStr);
builder.Services.AddSingleton(gridDs);

// CORS for the React frontend
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
        policy.AllowAnyOrigin()
              .AllowAnyHeader()
              .AllowAnyMethod());
});

var app = builder.Build();

app.UseCors();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference(options =>
    {
        options.Title = "Data-Grid API (.NET 10)";
    });
}

app.MapGet("/health", () => Results.Ok(new
{
    status = "ok",
    service = "DataGrid.Api",
    runtime = Environment.Version.ToString()
})).WithTags("Health");

app.MapOrderGrid(gridDs);
app.MapProductGrid(gridDs);

app.Run();
