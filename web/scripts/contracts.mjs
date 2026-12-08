import { readFile, mkdir, writeFile as writeOutput, readdir, unlink } from "node:fs/promises";
import { resolve, sep } from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { bundle, createConfig } from "@redocly/openapi-core";
import openapiTS, { astToString } from "openapi-typescript";
import { parse } from "yaml";
import { assertBundledReferences } from "./openapi-refs.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const contracts = resolve(root, "../docs/plan1/contracts");
await mkdir(resolve(root, "src/generated"), { recursive: true });
const references = [];
const bundleConfig = await createConfig({});
const files = new Map();
async function writeFile(path, body) {
  try {
    if (await readFile(path, "utf8") === body) return;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await writeOutput(path, body);
}
async function declarationFiles(group, declaration, names) {
  const name=String(declaration.name.escapedText);
  const folder=resolve(root,"src/generated");
  let imports=names.filter(other=>other!==name).map(other=>"import type { "+other+" } from \"./"+group+"-"+other+"\";").join("\n");
  const create=(part,items)=>ts.factory.createInterfaceDeclaration([ts.factory.createModifier(ts.SyntaxKind.ExportKeyword)],part,undefined,undefined,items);
  const prefix=group+"-"+name+"-part-";
  for(const entry of await readdir(folder)){
    if((entry.startsWith(prefix)||entry.startsWith(group+"-"+name+"-nested-"))&&entry.endsWith(".d.ts")){
      const target=resolve(folder,entry);
      if(!target.startsWith(folder+sep))throw Error("Generated declaration path escaped its folder");
      await unlink(target);
    }
  }
  // A map such as components.schemas can exceed one file on its own. Split its
  // properties before the existing outer-interface partitioning.
  if(ts.isInterfaceDeclaration(declaration)){
    const updated=[];
    for(const [mapIndex,member] of declaration.members.entries()){
      if(!ts.isPropertySignature(member)||!member.type||!ts.isTypeLiteralNode(member.type)||astToString([create("Map",[member])]).split("\n").length<=1750){updated.push(member);continue;}
      const chunks=[];let members=[];
      for(const property of member.type.members){
        if(members.length&&astToString([create("Map",[...members,property])]).split("\n").length>1700){chunks.push(members);members=[];}
        members.push(property);
      }
      if(members.length)chunks.push(members);
      const types=[];
      for(const [index,chunk] of chunks.entries()){
        const part="NestedMap"+mapIndex+"Part"+index;
        const filename=group+"-"+name+"-nested-"+mapIndex+"-"+index;
        const references=names.map(other=>"import type { "+other+" } from \"./"+group+"-"+other+"\";").join("\n");
        const body=references+"\n"+astToString([create(part,chunk)]);
        if(body.split("\n").length>1900)throw Error("Oversized generated map entry: "+name);
        await writeFile(resolve(folder,filename+".d.ts"),body);
        imports+="\nimport type { "+part+" } from \"./"+filename+"\";";
        types.push(ts.factory.createTypeReferenceNode(part));
      }
      updated.push(ts.factory.updatePropertySignature(member,member.modifiers,member.name,member.questionToken,ts.factory.createIntersectionTypeNode(types)));
    }
    declaration=ts.factory.updateInterfaceDeclaration(declaration,declaration.modifiers,declaration.name,declaration.typeParameters,declaration.heritageClauses,updated);
  }
  const text=astToString([declaration]);
  if((imports+"\n"+text).split("\n").length<=1900){
    await writeFile(resolve(folder,group+"-"+name+".d.ts"),imports+"\n"+text);
    return;
  }
  if(!ts.isInterfaceDeclaration(declaration))throw Error("Oversized generated declaration: "+name);
  const chunks=[];
  let members=[];
  for(const member of declaration.members){
    if(members.length && astToString([create("Part", [...members,member])]).split("\n").length>1750){chunks.push(members);members=[];}
    members.push(member);
  }
  if(members.length)chunks.push(members);
  const parts=chunks.map((_,index)=>"Part"+index);
  for(let index=0;index<chunks.length;index++){
    const body=imports+"\n"+astToString([create(parts[index],chunks[index])]);
    if(body.split("\n").length>1900)throw Error("Oversized generated member: "+name);
    await writeFile(resolve(folder,prefix+index+".d.ts"),body);
  }
  const links=parts.map((part,index)=>"import type { "+part+" } from \"./"+prefix+index+"\";").join("\n");
  await writeFile(resolve(folder,group+"-"+name+".d.ts"),links+"\nexport interface "+name+" extends "+parts.join(", ")+" {}\n");
}
async function expand(value, file, seen = new Set()) {
  if (value == null || typeof value !== "object") return value;
  if (value.$ref) {
    const [name, pointer = ""] = value.$ref.split("#");
    const source = name ? resolve(file, "..", name) : file;
    const key = source + "#" + pointer;
    if (seen.has(key)) return value;
    if (!files.has(source))
      files.set(source, parse(await readFile(source, "utf8")));
    const target = pointer
      ? pointer
          .slice(1)
          .split("/")
          .reduce(
            (v, k) => v[k.replaceAll("~1", "/").replaceAll("~0", "~")],
            files.get(source),
          )
      : files.get(source);
    return expand(target, source, new Set([...seen, key]));
  }
  if (Array.isArray(value))
    return Promise.all(value.map((v) => expand(v, file, seen)));
  return Object.fromEntries(
    await Promise.all(
      Object.entries(value).map(async ([k, v]) => [
        k,
        await expand(v, file, seen),
      ]),
    ),
  );
}
for (const group of ["business", "management"]) {
  const file = resolve(contracts, group + ".openapi.yaml");
  const schema = parse(await readFile(file, "utf8"));
  const { bundle: bundled, problems } = await bundle({
    ref: file,
    config: bundleConfig,
  });
  if (problems.some((p) => p.severity === "error"))
    throw new Error(problems.map((p) => p.message).join("\n"));
  assertBundledReferences(bundled.parsed);
  await writeFile(
    resolve(root, "src/generated", group + ".openapi.json"),
    JSON.stringify(bundled.parsed),
  );
  const ast = await openapiTS(bundled.parsed);
  const declarations = ast.filter((node) => node.name?.escapedText);
  const names = declarations.map((node) => String(node.name.escapedText));
  for (const declaration of declarations) {
    const name = String(declaration.name.escapedText);
    await declarationFiles(group,declaration,names);
  }
  await writeFile(
    resolve(root, "src/generated", group + ".d.ts"),
    names
      .map(
        (name) =>
          "export type { " + name + ' } from "./' + group + "-" + name + '";',
      )
      .join("\n") + "\n",
  );
  const deref = (value) =>
    value?.$ref?.startsWith("#/")
      ? value.$ref
          .slice(2)
          .split("/")
          .reduce((v, k) => v[k], schema)
      : value;
  for (const [path, sourceMethods] of Object.entries(schema.paths)) {
    const methods=await expand(sourceMethods,file);
    for (const [method, operation] of Object.entries(methods)) {
      references.push({
        path,
        method: method.toUpperCase(),
        summary: operation.summary,
        description: operation.description || "",
        englishDescription: operation["x-description-en"] || operation.description || "",
        group,
        input: await expand(
          operation.requestBody?.content?.["application/json"]?.schema || null,
          file,
        ),
        examples: operation.requestBody?.content?.["application/json"]?.examples || {},
        parameters: (operation.parameters || []).map(deref),
        english:
          operation.operationId?.replace(/([a-z])([A-Z])/g, "$1 $2") || path,
        outputs: await expand(
          Object.fromEntries(
            Object.entries(operation.responses).map(([status, response]) => [
              status,
              {
                description: response.description,
                example: response.content?.["application/json"]?.example || null,
                schema: response.content?.["application/json"]?.schema || null,
              },
            ]),
          ),
          file,
        ),
        responses: Object.keys(operation.responses),
      });
    }
  }
}
await writeFile(
  resolve(root, "src/generated/reference.json"),
  JSON.stringify(references),
);
