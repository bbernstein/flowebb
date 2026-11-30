import { Kind, FieldNode, OperationDefinitionNode } from "graphql";
import { TIDE_QUERY } from "../TideContext";

const fieldNames = (parent: FieldNode | OperationDefinitionNode, name: string): string[] => {
    const field = parent.selectionSet!.selections.find(
        (s): s is FieldNode => s.kind === Kind.FIELD && s.name.value === name
    );
    expect(field).toBeDefined();
    return field!.selectionSet!.selections
        .filter((s): s is FieldNode => s.kind === Kind.FIELD)
        .map((s) => s.name.value);
};

describe("TIDE_QUERY", () => {
    const op = TIDE_QUERY.definitions[0] as OperationDefinitionNode;
    const tides = op.selectionSet.selections[0] as FieldNode;

    it("requests localTime on predictions (needed for per-point DST offsets)", () => {
        expect(fieldNames(tides, "predictions")).toEqual(
            expect.arrayContaining(["timestamp", "height", "localTime"])
        );
    });

    it("requests localTime on extremes (needed for per-point DST offsets)", () => {
        expect(fieldNames(tides, "extremes")).toEqual(
            expect.arrayContaining(["type", "timestamp", "height", "localTime"])
        );
    });
});
